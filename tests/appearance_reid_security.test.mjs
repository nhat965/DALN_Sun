import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { AppearanceReidError, authorizeContainedFile } from "../packages/appearance_reid/index.mjs";

test("appearance authorization rejects an outside file",()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),"appearance-root-"));assert.throws(()=>authorizeContainedFile(root,path.join(process.cwd(),"package.json"),{maximumBytes:1e6}),error=>error instanceof AppearanceReidError&&error.code==="APPEARANCE_INPUT_UNAUTHORIZED")});
test("appearance authorization rejects oversized artifacts",()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),"appearance-size-"));const file=path.join(root,"x.bin");fs.writeFileSync(file,"1234");assert.throws(()=>authorizeContainedFile(root,file,{maximumBytes:3}),error=>error.code==="APPEARANCE_INPUT_SIZE_INVALID")});
test("appearance authorization rejects symlink escape",()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),"appearance-link-root-"));const outside=fs.mkdtempSync(path.join(os.tmpdir(),"appearance-link-outside-"));const target=path.join(outside,"model.onnx");fs.writeFileSync(target,"x");const link=path.join(root,"escape.onnx");fs.symlinkSync(target,link,"file");assert.throws(()=>authorizeContainedFile(root,link,{maximumBytes:1024}),error=>error.code==="APPEARANCE_INPUT_UNAUTHORIZED")});
