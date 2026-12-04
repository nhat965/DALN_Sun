"""D07 protocol v1, fixed before acquiring results.

Use UCI 502 (CC BY 4.0), first worksheet Year 2009-2010, 2010 Q1
[January 1, April 1). Normal sales are six-digit invoice lines with positive
integer quantity and positive GBP price. Count cancellation lines separately;
do not match them to sales. Unobserved dates have null aggregates. Dates with
records but no qualifying sales have an observed subtotal of zero. The target
is observed online sales, not demand, comprehensive accounting, or in-store
behavior. The adapter does not forecast or consume identity or video data.
"""

import argparse
import hashlib
import io
import json
import re
import sys
import zipfile
from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, localcontext
from pathlib import Path
from xml.parsers import expat

MAX_PAYLOAD = 64 * 1024 * 1024
MAX_SHEET = 384 * 1024 * 1024
MAX_STRINGS = 32 * 1024 * 1024
MAX_METADATA = 128 * 1024
MAX_ROWS = 600_000
HEADER = ("Invoice", "Quantity", "InvoiceDate", "Price")
COLUMNS = frozenset("ADEF")
START = date(2010, 1, 1)
END = date(2010, 4, 1)
SHEET_NAME = "Year 2009-2010"
INVOICE = re.compile(r"[0-9]{6}\Z")
CANCELLATION = re.compile(r"[Cc][0-9]{6}\Z")
SHEET_PATH = "xl/worksheets/sheet1.xml"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def member(archive, name, limit):
    info = archive.getinfo(name)
    require(not info.is_dir() and 0 < info.file_size <= limit, f"Archive member outside bounds: {name}")
    return archive.open(info)


def unique_members(archive, limit):
    names = archive.namelist()
    require(len(names) <= limit and len(set(names)) == len(names), "Unexpected archive members")


def parse_xml(stream, limit, start, end=None, characters=None):
    parser = expat.ParserCreate(namespace_separator=" ")

    def reject_declarations(*_args):
        raise ValueError("XML declarations for DTDs and entities are unsupported")

    parser.StartDoctypeDeclHandler = reject_declarations
    parser.EntityDeclHandler = reject_declarations
    parser.ExternalEntityRefHandler = reject_declarations
    parser.StartElementHandler = lambda name, attrs: start(name.rsplit(" ", 1)[-1], attrs)
    if end is not None:
        parser.EndElementHandler = lambda name: end(name.rsplit(" ", 1)[-1])
    if characters is not None:
        parser.CharacterDataHandler = characters
    size = 0
    while chunk := stream.read(64 * 1024):
        size += len(chunk)
        require(size <= limit, "Expanded XML exceeds the byte limit")
        parser.Parse(chunk, False)
    parser.Parse(b"", True)


def verify_workbook(workbook):
    sheet = None

    def workbook_element(name, attrs):
        nonlocal sheet
        if name == "workbookPr":
            require(attrs.get("date1904", "0") in {"0", "false"}, "Unsupported workbook date system")
        if name == "sheet" and sheet is None:
            identity = [value for key, value in attrs.items() if key.endswith("/relationships id")]
            require(attrs.get("name") == SHEET_NAME and len(identity) == 1, "Unexpected first worksheet")
            sheet = identity[0]

    matches = []

    def relationship(name, attrs):
        if name == "Relationship" and attrs.get("Id") == sheet:
            matches.append(attrs)

    with member(workbook, "xl/workbook.xml", MAX_METADATA) as stream:
        parse_xml(stream, MAX_METADATA, workbook_element)
    with member(workbook, "xl/_rels/workbook.xml.rels", MAX_METADATA) as stream:
        parse_xml(stream, MAX_METADATA, relationship)
    require(sheet and len(matches) == 1, "First worksheet relationship is missing or duplicated")
    target = matches[0]
    require(target.get("Target") in {"worksheets/sheet1.xml", "/xl/worksheets/sheet1.xml"}
            and target.get("Type", "").endswith("/worksheet")
            and target.get("TargetMode", "Internal") == "Internal", "Unexpected worksheet target")


def invoice_kind(value):
    if INVOICE.fullmatch(value):
        return "SALE"
    if CANCELLATION.fullmatch(value):
        return "CANCELLATION"
    return "OTHER_INVOICE" if value else "MISSING_INVOICE"


def shared_invoice_strings(workbook):
    """Keep only headers and invoice kinds, with no other raw strings stored."""
    values = {}
    index = 0
    text = None
    muted = False

    def start(name, _attrs):
        nonlocal text, muted
        if name == "si":
            text = ""
        elif name == "rPh":
            muted = True

    def characters(value):
        nonlocal text
        if text is not None and not muted:
            text = text[:32] + value[:max(0, 33 - len(text))]

    def end(name):
        nonlocal index, text, muted
        if name == "rPh":
            muted = False
        if name == "si":
            kind = text if text in HEADER else invoice_kind(text)
            if kind != "OTHER_INVOICE":
                values[index] = kind
            index += 1
            require(index <= MAX_ROWS, "Too many shared strings")
            text = None

    if "xl/sharedStrings.xml" in workbook.NameToInfo:
        with member(workbook, "xl/sharedStrings.xml", MAX_STRINGS) as stream:
            parse_xml(stream, MAX_STRINGS, start, end, characters)
    return values, index


def read_selected_rows(workbook, consume):
    row = None
    column = None
    value_type = None
    capturing = False
    buffer = ""
    rows = 0

    def start(name, attrs):
        nonlocal row, column, value_type, capturing, buffer, rows
        if name == "row":
            rows += 1
            require(rows <= MAX_ROWS and row is None, "Invalid or excessive worksheet rows")
            row = {}
        elif name == "c" and row is not None:
            match = re.fullmatch(r"([A-Z]{1,3})[1-9][0-9]{0,6}", attrs.get("r", ""))
            require(match, "Invalid cell reference")
            candidate = match[1]
            column = candidate if candidate in COLUMNS else None
            value_type = attrs.get("t", "n")
            buffer = ""
        elif column and (name == "v" or (value_type == "inlineStr" and name == "t")):
            capturing = True
        elif column and name == "f":
            raise ValueError("Formula in selected worksheet columns")

    def characters(value):
        nonlocal buffer
        if capturing:
            require(len(buffer) + len(value) <= 128, "Selected cell exceeds text limit")
            buffer += value

    def end(name):
        nonlocal row, column, capturing
        if name in {"v", "t"}:
            capturing = False
        elif name == "c" and column:
            require(column not in row, "Duplicate selected cell")
            row[column] = value_type, buffer
            column = None
        elif name == "row":
            consume(rows, row)
            row = None

    with member(workbook, SHEET_PATH, MAX_SHEET) as stream:
        parse_xml(stream, MAX_SHEET, start, end, characters)
    require(rows > 1, "Missing worksheet data")


def parsed_decimal(cell, limit):
    kind, value = cell
    if kind != "n" or not re.fullmatch(r"[+-]?\d{1,12}(?:\.\d{1,20})?(?:[Ee][+-]?\d{1,2})?", value):
        return None
    try:
        parsed = Decimal(value)
    except InvalidOperation:
        return None
    return parsed if abs(parsed) <= limit and parsed.as_tuple().exponent >= -20 else None


def aggregate(workbook):
    strings, shared_count = shared_invoice_strings(workbook)
    counts = Counter()
    daily = defaultdict(Counter)
    prices = defaultdict(Decimal)
    empty = ("n", "")

    def resolved(cell, header=False):
        kind, value = cell
        if kind != "s":
            return value if header else invoice_kind(value) if kind in {"n", "str", "inlineStr"} else "OTHER_INVOICE"
        require(re.fullmatch(r"[0-9]{1,7}", value) and int(value) < shared_count, "Invalid shared-string reference")
        return strings.get(int(value), "OTHER_INVOICE")

    def consume(row_number, row):
        if row_number == 1:
            require(tuple(resolved(row.get(key, empty), header=True) for key in "ADEF") == HEADER,
                    "Unexpected selected sheet headers")
            return
        if not any(value for _, value in row.values()):
            counts["empty_selected_rows"] += 1
            return
        counts["rows_with_selected_values"] += 1
        serial = parsed_decimal(row.get("E", empty), 100_000)
        if serial is None or serial < 61:
            counts["rows_without_usable_date_full_sheet"] += 1
            return
        day = date(1899, 12, 30) + timedelta(days=int(serial))
        if not START <= day < END:
            counts["outside_quarter_rows"] += 1
            return
        current = daily[day]
        counts["quarter_rows"] += 1
        current["source_rows"] += 1
        kind = resolved(row.get("A", empty))
        if kind != "SALE":
            bucket = kind.lower() + "_lines"
        else:
            quantity = parsed_decimal(row.get("D", empty), 10**9)
            price = parsed_decimal(row.get("F", empty), 10**9)
            if quantity is None or price is None or quantity != quantity.to_integral_value():
                bucket = "invalid_amount_lines"
            elif quantity <= 0 or price <= 0:
                bucket = "nonpositive_amount_lines"
            else:
                bucket = "qualifying_sales_lines"
                current["sold_units"] += int(quantity)
                counts["sold_units"] += int(quantity)
                prices[day] += int(quantity) * price
        current[bucket] += 1
        counts[bucket] += 1

    read_selected_rows(workbook, consume)
    rows = []
    daily_keys = ("source_rows", "qualifying_sales_lines", "cancellation_lines", "sold_units")
    for offset in range((END - START).days):
        day = START + timedelta(days=offset)
        stats = daily.get(day)
        rows.append({"date": day.isoformat(), "status": "ROWS_PRESENT" if stats else "NO_ROWS_OBSERVED",
                     **{key: stats[key] if stats else None for key in daily_keys},
                     "observed_sales_value_gbp": format(prices[day], "f") if stats else None})
    return {"accounting": dict(counts), "daily": rows, "observed_sales_value_gbp": format(sum(prices.values(), Decimal(0)), "f"),
            "dates_with_rows": len(daily), "dates_without_rows": len(rows) - len(daily)}


def evaluate(source, expected_hash):
    require(re.fullmatch(r"[0-9a-f]{64}", expected_hash), "Use a pinned lowercase SHA-256")
    require(expected_hash == "572e36277c2390fbfde10664750731e0a86f55e33470d91919085f0408e67bfb",
            "SHA-256 differs from the qualified UCI 502 archive")
    with source.open("rb") as stream:
        outer = stream.read(MAX_PAYLOAD + 1)
    require(len(outer) <= MAX_PAYLOAD, "Input archive exceeds the byte limit")
    digest = hashlib.sha256(outer).hexdigest()
    require(digest == expected_hash, "Input archive SHA-256 mismatch")
    with zipfile.ZipFile(io.BytesIO(outer)) as archive:
        unique_members(archive, 16)
        with member(archive, "online_retail_II.xlsx", MAX_PAYLOAD) as stream:
            payload = stream.read(MAX_PAYLOAD + 1)
    require(len(payload) <= MAX_PAYLOAD, "Workbook exceeds the byte limit")
    with zipfile.ZipFile(io.BytesIO(payload)) as workbook, localcontext() as decimal_context:
        decimal_context.prec = 50
        unique_members(workbook, 64)
        verify_workbook(workbook)
        results = aggregate(workbook)
    return {
        "protocol": "uci-online-retail-ii-2010-q1-v1", "classification": "REAL_ONLINE_RETAIL_RESEARCH",
        "source": {"uci_dataset_id": 502, "doi": "10.24432/C5CG6D", "license": "CC-BY-4.0",
                   "archive_sha256": digest, "workbook_sha256": hashlib.sha256(payload).hexdigest(), "sheet": SHEET_NAME},
        "quarter": {"start_inclusive": START.isoformat(), "end_exclusive": END.isoformat(), "currency": "GBP",
                    "timestamp_policy": "Workbook civil dates; timezone not supplied"},
        "forecast": {"status": "NOT_EVALUATED", "reason": "Transaction rows do not establish coverage outside observed records or unconstrained demand."},
        **results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Official UCI ZIP (local, already acquired)")
    parser.add_argument("--sha256", required=True, help="Pinned SHA-256 of the outer ZIP")
    args = parser.parse_args()
    try:
        result = evaluate(args.archive, args.sha256)
    except (KeyError, OSError, ValueError, zipfile.BadZipFile, expat.ExpatError) as error:
        print(f"UCI evaluation failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
