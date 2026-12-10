import { GfmOutreachDispatch } from '../types';
import { MonthlyGfmReport } from './gfmAgentTools';

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds an editorial, print-optimized NAAC/NBA Monthly GFM Audit Dossier HTML document.
 */
export function buildMonthlyGfmAuditHtml(params: {
  instituteName: string;
  departmentName?: string;
  report: MonthlyGfmReport;
  dispatches: GfmOutreachDispatch[];
}): string {
  const { instituteName, departmentName, report, dispatches } = params;
  const monthDispatches = dispatches.filter(d => d.sentAt.startsWith(report.month));

  const defaulterRows =
    report.defaultersBelow75.length === 0
      ? `<tr><td colspan="5" class="muted center">No defaulters below 75% in this batch.</td></tr>`
      : report.defaultersBelow75
          .map(
            d => `
            <tr>
              <td class="mono">${escapeHtml(d.rollNo)}</td>
              <td><strong>${escapeHtml(d.name)}</strong></td>
              <td class="mono">${d.attended} / ${d.total}</td>
              <td class="mono"><strong>${d.percentage}%</strong></td>
              <td>
                <span class="badge ${d.isPointOfNoReturn ? 'badge-rose' : 'badge-amber'}">
                  ${d.isPointOfNoReturn ? 'Point of No Return (HOD Review)' : 'Recoverable Below 75%'}
                </span>
              </td>
            </tr>`
          )
          .join('');

  const counselingRows =
    report.counselingSummary.logs.length === 0
      ? `<tr><td colspan="5" class="muted center">No counseling logs recorded for ${escapeHtml(report.month)}.</td></tr>`
      : report.counselingSummary.logs
          .map(
            log => `
            <tr>
              <td class="mono">${escapeHtml(log.sessionDate)}${log.startTime ? ` ${escapeHtml(log.startTime)}` : ''}</td>
              <td><strong>${escapeHtml(log.studentName)}</strong> (${escapeHtml(log.studentRollNo)})</td>
              <td class="mono">${escapeHtml(log.issueCategory.replace(/_/g, ' ').toUpperCase())}</td>
              <td>${escapeHtml(log.summaryNotes)}<br/><span class="muted">Action: ${escapeHtml(log.actionAgreed)}</span></td>
              <td><span class="badge ${log.status === 'completed' ? 'badge-teal' : 'badge-amber'}">${escapeHtml(log.status.toUpperCase())}</span></td>
            </tr>`
          )
          .join('');

  const outreachRows =
    monthDispatches.length === 0
      ? `<tr><td colspan="4" class="muted center">No parent or HOD advisories dispatched during ${escapeHtml(report.month)}.</td></tr>`
      : monthDispatches
          .map(
            d => `
            <tr>
              <td class="mono">${escapeHtml(new Date(d.sentAt).toLocaleDateString())}</td>
              <td><strong>${escapeHtml(d.recipientLabel)}</strong>${d.recipientEmail ? `<br/><span class="muted mono">${escapeHtml(d.recipientEmail)}</span>` : ''}</td>
              <td>${escapeHtml(d.subject)}</td>
              <td class="mono">${escapeHtml(d.channel.toUpperCase())} &bull; ${escapeHtml(d.deliveryStatus.replace(/_/g, ' ').toUpperCase())}</td>
            </tr>`
          )
          .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>GFM Monthly Audit Report - ${escapeHtml(report.month)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Inter, Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      margin: 0;
      padding: 28px 34px;
      font-size: 12px;
      line-height: 1.45;
    }
    .header {
      border-bottom: 2px solid #0F172A;
      padding-bottom: 14px;
      margin-bottom: 18px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
    }
    .eyebrow {
      font-family: monospace;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #0D9488;
      margin-bottom: 4px;
    }
    h1 { font-size: 20px; margin: 0; color: #0F172A; }
    .sub { font-size: 11px; color: #475569; margin-top: 4px; }
    .meta { text-align: right; font-family: monospace; font-size: 11px; color: #334155; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 20px;
    }
    .kpi {
      border: 1px solid #CBD5E1;
      border-radius: 6px;
      padding: 10px 12px;
      background: #F8FAFC;
    }
    .kpi-label {
      font-family: monospace;
      font-size: 10px;
      text-transform: uppercase;
      color: #64748B;
      display: block;
    }
    .kpi-val {
      font-family: monospace;
      font-size: 18px;
      font-weight: 700;
      color: #0F172A;
      margin-top: 2px;
      display: block;
    }
    h2 {
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-left: 3px solid #0D9488;
      padding-left: 8px;
      margin: 20px 0 8px;
      color: #0F172A;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11px;
    }
    th, td {
      border: 1px solid #E2E8F0;
      padding: 7px 9px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #F1F5F9;
      font-family: monospace;
      font-size: 10px;
      text-transform: uppercase;
      color: #334155;
    }
    .mono { font-family: monospace; }
    .muted { color: #64748B; font-size: 10px; }
    .center { text-align: center; padding: 14px; }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-family: monospace;
      font-size: 9px;
      font-weight: 700;
    }
    .badge-rose { background: #FFE4E6; color: #9F1239; border: 1px solid #FECDD3; }
    .badge-amber { background: #FEF3C7; color: #92400E; border: 1px solid #FDE68A; }
    .badge-teal { background: #CCFBF1; color: #115E59; border: 1px solid #99F6E4; }
    .signatures {
      margin-top: 38px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 28px;
      page-break-inside: avoid;
    }
    .sig-box {
      border-top: 1px solid #94A3B8;
      padding-top: 6px;
      font-size: 11px;
      color: #334155;
      text-align: center;
    }
    @media print {
      body { padding: 14px; }
      @page { margin: 14mm; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="eyebrow">NAAC / NBA Academic Mentoring Compliance Dossier</div>
      <h1>${escapeHtml(instituteName)}</h1>
      <div class="sub">
        ${departmentName ? `Department of ${escapeHtml(departmentName)} &bull; ` : ''}
        Divisions: ${escapeHtml(report.divisionNames.join(', ') || 'Mentored Batch')}
      </div>
    </div>
    <div class="meta">
      <div><strong>Audit Month:</strong> ${escapeHtml(report.month)}</div>
      <div><strong>GFM Mentor:</strong> ${escapeHtml(report.gfmTeacherName)}</div>
      <div><strong>Generated:</strong> ${escapeHtml(new Date(report.generatedAt).toLocaleDateString())}</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <span class="kpi-label">Batch Avg Attendance</span>
      <span class="kpi-val">${report.batchAveragePct}%</span>
      <span class="muted">${report.totalStudents} Mentored Student(s)</span>
    </div>
    <div class="kpi">
      <span class="kpi-label">Defaulters (&lt; 75%)</span>
      <span class="kpi-val">${report.defaultersBelow75.length}</span>
      <span class="muted">${report.defaultersBelow75.filter(d => d.isPointOfNoReturn).length} Point-of-No-Return</span>
    </div>
    <div class="kpi">
      <span class="kpi-label">Counseling Sessions</span>
      <span class="kpi-val">${report.counselingSummary.completedCount}</span>
      <span class="muted">${report.counselingSummary.scheduledCount} Scheduled Upcoming</span>
    </div>
    <div class="kpi">
      <span class="kpi-label">Leave / OD &amp; Notices</span>
      <span class="kpi-val">${report.leaveOdSummary.totalExcusedLectures} hrs</span>
      <span class="muted">${report.leaveOdSummary.approvedCount} OD Approved &bull; ${monthDispatches.length} Notices</span>
    </div>
  </div>

  <h2>1. Attendance Defaulters &amp; Condonation Risk (&lt; 75%)</h2>
  <table>
    <thead>
      <tr>
        <th>Roll No</th>
        <th>Student Name</th>
        <th>Attended / Total</th>
        <th>Attendance %</th>
        <th>Risk Classification</th>
      </tr>
    </thead>
    <tbody>${defaulterRows}</tbody>
  </table>

  <h2>2. Guardian Faculty Member (GFM) Counseling Log</h2>
  <table>
    <thead>
      <tr>
        <th>Date / Time</th>
        <th>Student</th>
        <th>Category</th>
        <th>Summary &amp; Action Plan</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>${counselingRows}</tbody>
  </table>

  <h2>3. Parent &amp; HOD Outreach Audit Trail</h2>
  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Recipient</th>
        <th>Subject</th>
        <th>Channel &amp; Status</th>
      </tr>
    </thead>
    <tbody>${outreachRows}</tbody>
  </table>

  <div class="signatures">
    <div class="sig-box">
      <strong>${escapeHtml(report.gfmTeacherName)}</strong><br/>
      Guardian Faculty Member (GFM)
    </div>
    <div class="sig-box">
      <strong>Head of Department (HOD)</strong><br/>
      Department Verification
    </div>
    <div class="sig-box">
      <strong>Principal / Dean Academics</strong><br/>
      Institutional Audit Seal
    </div>
  </div>
</body>
</html>`;
}

/**
 * Opens a clean print/PDF preview dialog for the GFM NAAC Audit Dossier.
 * Falls back to downloading a standalone HTML file if popups are blocked.
 */
export function printMonthlyGfmAuditPdf(params: {
  instituteName: string;
  departmentName?: string;
  report: MonthlyGfmReport;
  dispatches: GfmOutreachDispatch[];
}): { mode: 'print_dialog' | 'html_download' } {
  const html = buildMonthlyGfmAuditHtml(params);
  const printWindow = window.open('', '_blank', 'width=960,height=720');

  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 300);
    return { mode: 'print_dialog' };
  }

  // Fallback if browser blocks popup window
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `GFM_NAAC_Audit_Dossier_${params.report.month}.html`;
  link.click();
  URL.revokeObjectURL(url);
  return { mode: 'html_download' };
}
