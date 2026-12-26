(() => {
  // diagnostics.ts
  var NO_DIAGNOSTICS_TEXT = "No background errors recorded";
  var WAITING_DIAGNOSTICS_TEXT = "Waiting for the background to answer";
  var DIAGNOSTICS_HISTORY_LIMIT = 5;
  function diagnosticsTimeText(at) {
    const when = new Date(at);
    if (isNaN(when.getTime()))
      return "";
    return when.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  function diagnosticsLineText(record, waiting = false) {
    if (waiting)
      return WAITING_DIAGNOSTICS_TEXT;
    if (!record || !record.message)
      return NO_DIAGNOSTICS_TEXT;
    return `Last background error \u2014 ${diagnosticsTimeText(record.at)}: ${record.message}`;
  }
  function diagnosticsHistoryLines(history, newest) {
    const list = Array.isArray(history) ? history : [];
    const older = list.filter(
      (item) => !(newest && item.at === newest.at && item.message === newest.message)
    );
    return older.slice(0, DIAGNOSTICS_HISTORY_LIMIT - 1).map((item) => `${diagnosticsTimeText(item.at)}: ${item.message}`);
  }
})();
