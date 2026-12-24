function doPost(e) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        "Thời gian nộp",
        "Loại",
        "Họ và tên",
        "Lớp",
        "Tên đề / Chuyên đề",
        "Kết quả",
        "Chi tiết",
        "Thời gian làm (giây)",
        "Số lần rời tab"
      ]);
    }
    var data = JSON.parse(e.postData.contents);
    sheet.appendRow([
      new Date(),
      data.kind || "Thi thử",
      data.name || "",
      data.className || "",
      data.examTitle || "",
      data.resultText || (data.total7 !== undefined ? data.total7 + "/7" : ""),
      data.detailText || ("P1:" + (data.p1 || 0) + " P2:" + (data.p2 || 0) + " P3:" + (data.p3 || 0)),
      data.elapsedSeconds || 0,
      data.tabSwitches || 0
    ]);
    return ContentService.createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
