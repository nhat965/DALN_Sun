const thresholds = Object.freeze({
  minimumSubjects: 4,
  merchandisingShare: 0.75,
  occupancyPeak: 4,
  entranceFlowCount: 3,
  entranceFlowShare: 0.75,
  checkoutOccupancy: 3,
  checkoutSamples: 3,
  lowEngagementShare: 0.25,
});

function hasCompleteTimeline(samples, { startSeconds, endSeconds, sampleSeconds }) {
  const intervals = (endSeconds - startSeconds) / sampleSeconds;
  return Number.isFinite(startSeconds) && Number.isFinite(endSeconds) && sampleSeconds > 0 &&
    Number.isSafeInteger(intervals) && intervals > 0 && samples?.length === intervals + 1 &&
    samples.every(({ seconds, count }, index) => seconds === startSeconds + sampleSeconds * index &&
      Number.isSafeInteger(count) && count >= 0);
}

export function buildSimulationInsights(overview) {
  const { schemaVersion, scope, provenance, totals, floor, zoneMetrics, transitions, occupancy, zoneOccupancy } = overview;
  if (schemaVersion !== 1 || scope?.mode !== 'SIMULATION' || scope.classification !== 'SIMULATED_DATA' ||
      provenance?.classification !== scope.classification || provenance?.fixtureId !== scope.id) {
    throw new TypeError('Decision rules require SIMULATED_DATA in SIMULATION mode');
  }
  if (!Number.isSafeInteger(totals.visitors) || totals.visitors < thresholds.minimumSubjects ||
      !hasCompleteTimeline(occupancy.samples, scope) || occupancy.samples.some(({ count }) => count > totals.visitors)) {
    return [];
  }
  const rules = [];
  const scopeLabel = `${scope.id} · ${scope.startSeconds}–${scope.endSeconds} giây · SIMULATED_DATA`;
  const emit = insight => rules.push({ ...insight, scope: scopeLabel });
  const zones = new Map(floor.zones.map(zone => [zone.id, zone]));
  const products = zoneMetrics.filter(metric => zones.get(metric.zoneId)?.kind === 'product' &&
    Number.isSafeInteger(metric.visitors) && metric.visitors >= 0 && metric.visitors <= totals.visitors &&
    metric.engagement === metric.visitors / totals.visitors)
    .sort((a, b) => b.engagement - a.engagement || a.zoneId.localeCompare(b.zoneId));

  const featured = products[0];
  if (featured?.engagement >= thresholds.merchandisingShare) {
    emit({ id: 'merchandising', title: 'Thử nghiệm vị trí trưng bày',
      kpi: `Tỷ lệ lượt ghé ${zones.get(featured.zoneId).label} (${featured.visitors}/${totals.visitors})`,
      value: featured.engagement, unit: 'ratio',
      reason: 'Nhiều hành trình trong fixture đi qua khu vực này, phù hợp để thử một vị trí trưng bày.',
      conditions: 'Quy tắc mô phỏng: ≥4 hành trình đủ điều kiện và tỷ lệ ghé ≥75%. Pilot cần đo độ phủ và nhóm giờ tương đương.',
      limitations: 'Ghé vùng cho biết mức tiếp xúc, chưa cho biết ý định mua hoặc doanh thu.',
      evaluation: 'Luân phiên vị trí trong các khung giờ tương đương và so sánh tỷ lệ ghé, thời gian lưu cùng mẫu số hợp lệ.',
    });
  }

  const peak = occupancy.samples.reduce((best, sample) => sample.count > best.count ? sample : best);
  if (peak.count >= thresholds.occupancyPeak) {
    emit({ id: 'staffing', title: 'Thử bố trí nhân viên ở nhịp đông',
      kpi: 'Occupancy đỉnh toàn mặt bằng mô phỏng', value: peak.count, unit: 'lượt đồng thời',
      reason: `Đỉnh đầu tiên xuất hiện ở giây ${peak.seconds}; đây là thời điểm để kiểm tra tải phục vụ.`,
      conditions: 'Quy tắc mô phỏng: đỉnh ≥4 và có mẫu đầy đủ. Pilot cần giờ mở cửa và số liệu gián đoạn phục vụ.',
      limitations: 'Dữ liệu giây của fixture chưa thể dùng để suy ra giờ cao điểm hoặc nhu cầu nhân sự.',
      evaluation: 'So sánh thời gian phản hồi và phút công việc trên các ca có lượng khách tương đương.',
    });
  }

  const entrance = floor.zones.find(zone => zone.kind === 'entrance');
  const outgoing = transitions.filter(edge => entrance && edge.from === entrance.id && zones.has(edge.to) &&
    Number.isSafeInteger(edge.count) && edge.count > 0);
  if (outgoing.length) {
    const busiest = outgoing.reduce((best, edge) => edge.count > best.count ? edge : best);
    const total = outgoing.reduce((sum, edge) => sum + edge.count, 0);
    const share = busiest.count / total;
    if (busiest.count >= thresholds.entranceFlowCount && share >= thresholds.entranceFlowShare) {
      emit({ id: 'flow', title: 'Kiểm tra lối di chuyển từ cửa vào',
        kpi: `Tỷ trọng chuyển trực tiếp đến ${zones.get(busiest.to).label} (${busiest.count}/${total})`,
        value: share, unit: 'ratio', reason: 'Các chuyển vùng trực tiếp từ cửa vào tập trung trên một hướng.',
        conditions: 'Quy tắc mô phỏng: một hướng có ≥3 chuyển tiếp và ≥75% trong số lần chuyển trực tiếp từ cửa vào.',
        limitations: 'Mẫu số chỉ gồm cặp vùng quan sát kế tiếp. Dữ liệu chưa đo tắc nghẽn hoặc độ rộng lối đi.',
        evaluation: 'Nếu có nhãn ùn tắc, thử điều chỉnh hướng dẫn lối đi và so sánh thời gian qua đoạn cùng mật độ theo khung giờ.',
      });
    }
  }

  const checkout = floor.zones.find(zone => zone.kind === 'checkout');
  const checkoutSamples = zoneOccupancy.find(row => row.zoneId === checkout?.id)?.samples;
  if (hasCompleteTimeline(checkoutSamples, scope) && checkoutSamples.every((sample, index) => sample.count <= occupancy.samples[index].count)) {
    let best = 0;
    let run = 0;
    let end = null;
    for (const sample of checkoutSamples) {
      run = sample.count >= thresholds.checkoutOccupancy ? run + 1 : 0;
      if (run > best) {
        best = run;
        end = sample.seconds;
      }
    }
    if (best >= thresholds.checkoutSamples) {
      emit({ id: 'checkout', title: 'Kiểm tra tải tại quầy thanh toán',
        kpi: 'Chuỗi mẫu liên tiếp có occupancy vùng checkout ≥3', value: best, unit: 'mẫu liên tiếp',
        reason: `Số lượt hiện diện duy trì quanh quầy từ giây ${end - (best - 1) * scope.sampleSeconds} đến giây ${end}.`,
        conditions: 'Quy tắc mô phỏng: ≥3 lượt hiện diện trong ≥3 mẫu liên tiếp. Pilot cần vùng hàng đợi và mốc phục vụ.',
        limitations: 'Hiện diện trong vùng checkout chưa xác định ai đang xếp hàng, thời gian chờ hoặc giao dịch.',
        evaluation: 'Đối chiếu mốc vào hàng và bắt đầu phục vụ trước/sau thử mở thêm quầy, với nhịp khách đến tương đương.',
      });
    }
  }

  const low = products.at(-1);
  if (low?.engagement <= thresholds.lowEngagementShare) {
    emit({ id: 'low-engagement', title: 'Xem lại khả năng tiếp cận khu ít được ghé',
      kpi: `Tỷ lệ lượt ghé ${zones.get(low.zoneId).label} (${low.visitors}/${totals.visitors})`, value: low.engagement, unit: 'ratio',
      reason: 'Ít hành trình trong fixture có mẫu tại khu này, phù hợp để kiểm tra hướng tiếp cận hoặc biển chỉ dẫn.',
      conditions: 'Quy tắc mô phỏng: ≥4 hành trình đủ điều kiện và tỷ lệ ghé ≤25%. Pilot cần kiểm tra vùng bị khuất và giờ hoạt động.',
      limitations: 'Tỷ lệ này chưa đo nhu cầu sản phẩm. Camera có thể bỏ sót hành trình khi vùng bị khuất.',
      evaluation: 'Thử thay biển chỉ dẫn, so sánh lượt ghé và thời gian lưu với cùng điều kiện quan sát.',
    });
  }
  return rules;
}
