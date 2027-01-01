// Date and revision are paired. Each later session has its own source and score indexes.
export const transferDates = ['2020-03-30', '2020-04-04', '2020-04-06', '2020-04-11', '2020-04-20', '2020-04-25'] as const;
export const intradayDates = ['2020-03-23','2020-03-28',...transferDates] as const;
export const originalRevision = 'nhi-116285-20200323-28-v1';
export const transferRevision = 'nhi-116285-transfer-20200330-0425-v1';
export const isTransfer = (date: string) => transferDates.some(v => v === date);
export const scopeMatches = (date: string, revision: string) => isTransfer(date)
  ? revision === transferRevision : (date === '2020-03-23' || date === '2020-03-28') && revision === originalRevision;
