import {
  convertCsvTextToQbo,
  convertOfxTextToQbo,
  detectCsvMapping,
  formatCents,
  parseCsv,
} from './converter.js';

// 反馈入口收件邮箱 —— 改成你自己的邮箱（GitHub Pages 无后端，用 mailto 收集反馈）
const FEEDBACK_EMAIL = 'your-email@example.com';

const pages = {
  home: {
    title: 'QBO converter with reconciliation report',
    dek: 'Convert OFX, QFX, or CSV into QBO in your browser. Review totals and warnings before downloading.',
    mode: 'ofx',
    copyTitle: 'Private browser-side conversion for bookkeeping files',
    copy:
      'ImportCheck is a file-format conversion tool for structured bank exports. It does not provide accounting, tax, or financial advice, and it is not affiliated with, endorsed by, or sponsored by Intuit Inc.',
  },
  ofx: {
    title: 'Convert OFX to QBO for QuickBooks — Browser-Only, No Uploads',
    dek: 'Turn bank-exported OFX files into QBO Web Connect files for QuickBooks. Your file stays in your browser, and you get a conversion report before importing.',
    mode: 'ofx',
    copyTitle: 'OFX conversion boundary',
    copy:
      'This page keeps the source OFX file on your device and creates QBO text locally. Real QuickBooks Desktop and Online import behavior can vary by version, so verify the generated file before using it in accounting records.',
    audience:
      'This tool is for bookkeepers, accountants, freelancers, and small business owners who need to import OFX bank exports into QuickBooks as QBO Web Connect files.',
    useCases: [
      { scenario: 'Your bank only exports OFX', pain: 'QuickBooks will not accept the file as-is', solution: 'Convert it into a QBO Web Connect file' },
      { scenario: 'A client sends you a bank export', pain: 'You need to process it quickly', solution: 'Convert locally in your browser — nothing is uploaded' },
      { scenario: 'You worry about wrong amounts', pain: 'Financial files cannot be imported blindly', solution: 'Get a report: transaction count, debit/credit totals, date range' },
      { scenario: 'You handle many clients repeatedly', pain: 'Re-setting up every time is tedious', solution: 'Saved client templates (coming soon)' },
    ],
    trust:
      'Your OFX file is processed locally in your browser. It is not uploaded to our server. Always review the generated QBO and conversion report before importing into QuickBooks.',
    feedback: true,
  },
  csv: {
    title: 'CSV to QBO converter',
    dek: 'Map common bank CSV columns into signed QBO transactions and check running-balance consistency when balances are present.',
    mode: 'csv',
    copyTitle: 'CSV mapping policy',
    copy:
      'The converter auto-detects common Date, Description, Amount, Debit, Credit, Balance, and ID columns. If the file is ambiguous, conversion stops instead of guessing.',
  },
  qfx: {
    title: 'QFX to QBO converter',
    dek: 'Convert QFX/OFX Web Connect text into QBO while preserving transaction dates, amounts, FITIDs, names, and memos.',
    mode: 'qfx',
    copyTitle: 'QFX compatibility note',
    copy:
      'QFX and QBO are both OFX-family text formats, but QuickBooks acceptance depends on its current Web Connect rules. This tool creates the candidate file and report; you still need to verify import results.',
  },
};

const state = {
  mode: document.body.dataset.defaultMode || pages[document.body.dataset.page]?.mode || 'ofx',
  fileName: '',
  fileText: '',
  csvHeaders: [],
  result: null,
  qboUrl: '',
  reportUrl: '',
};

const app = document.querySelector('#app');
const page = pages[document.body.dataset.page] || pages.home;

app.innerHTML = `
  <header class="topbar">
    <a class="brand" href="index.html">ImportCheck</a>
    <nav aria-label="Primary">
      <a href="ofx-to-qbo.html">OFX to QBO</a>
      <a href="csv-to-qbo.html">CSV to QBO</a>
      <a href="qfx-to-qbo.html">QFX to QBO</a>
      <a href="privacy.html">Privacy</a>
    </nav>
  </header>

  <main>
    <section class="tool-hero">
      <div class="hero-copy">
        <p class="eyebrow">Browser-only finance file conversion</p>
        <h1>${page.title}</h1>
        <p>${page.dek}</p>
      </div>
      <div class="status-strip" aria-label="Product limits">
        <span>Files stay local</span>
        <span>No login</span>
        <span>Verify before import</span>
      </div>
    </section>

    ${page.trust ? `
    <section class="trust-banner" aria-label="Privacy and safety">
      <strong>Browser-only &middot; No uploads</strong>
      <p>${page.trust}</p>
    </section>` : ''}

    <section class="workspace" aria-label="Converter workspace">
      <div class="modebar" role="tablist" aria-label="Conversion type">
        <button type="button" data-mode="ofx">OFX</button>
        <button type="button" data-mode="qfx">QFX</button>
        <button type="button" data-mode="csv">CSV</button>
      </div>

      <section class="panel input-panel">
        <div class="panel-title">
          <h2>Source</h2>
          <button type="button" class="secondary" id="sampleButton">Load sample</button>
        </div>
        <label class="file-drop">
          <input id="fileInput" type="file" accept=".ofx,.qfx,.qbo,.csv,text/csv,text/plain" />
          <span id="fileLabel">Choose a file</span>
        </label>
        <textarea id="pasteInput" spellcheck="false" placeholder="Paste OFX, QFX, or CSV text"></textarea>
        <div class="csv-mapping hidden" id="csvMapping"></div>
      </section>

      <section class="panel options-panel">
        <div class="panel-title">
          <h2>QBO settings</h2>
        </div>
        <div class="field-grid">
          <label>
            Account type
            <select id="accountType">
              <option value="CHECKING">Checking</option>
              <option value="SAVINGS">Savings</option>
              <option value="CREDITCARD">Credit card</option>
            </select>
          </label>
          <label>
            INTU.BID
            <input id="intuBid" inputmode="numeric" value="3000" />
          </label>
          <label id="bankIdField">
            Bank ID
            <input id="bankId" value="123456789" />
          </label>
          <label>
            Account ID
            <input id="acctId" value="0001" />
          </label>
          <label>
            Currency
            <input id="currency" value="USD" maxlength="3" />
          </label>
        </div>
        <p class="fineprint">Conversion tool only. Not financial, tax, accounting, or legal advice. Not affiliated with Intuit Inc.</p>
        <button type="button" class="primary" id="convertButton">Convert</button>
        <p class="error" id="errorBox" role="alert"></p>
      </section>

      <section class="panel output-panel">
        <div class="panel-title">
          <h2>Report</h2>
          <span id="reportState">No conversion yet</span>
        </div>
        <dl class="metrics">
          <div><dt>Transactions</dt><dd id="metricCount">0</dd></div>
          <div><dt>Debits</dt><dd id="metricDebits">$0.00</dd></div>
          <div><dt>Credits</dt><dd id="metricCredits">$0.00</dd></div>
          <div><dt>Net</dt><dd id="metricNet">$0.00</dd></div>
          <div><dt>Date range</dt><dd id="metricDates">N/A</dd></div>
          <div><dt>Balance check</dt><dd id="metricBalance">N/A</dd></div>
        </dl>
        <div id="warnings" class="warnings"></div>
        <label class="ack">
          <input id="ackInput" type="checkbox" />
          I reviewed the summary and will verify the converted file before importing it.
        </label>
        <div class="download-row">
          <a class="button disabled" id="downloadQbo" download="converted.qbo">Download QBO</a>
          <a class="button secondary disabled" id="downloadReport" download="conversion-report.json">Download report</a>
        </div>
      </section>
    </section>

    ${page.audience ? `
    <section class="audience-band" aria-label="Who is this for">
      <h2>Who is this for?</h2>
      <p>${page.audience}</p>
    </section>` : ''}

    ${page.useCases ? `
    <section class="usecases-band" aria-label="Common use cases">
      <h2>Common use cases</h2>
      <table class="usecases">
        <thead><tr><th>Scenario</th><th>Pain</th><th>How this helps</th></tr></thead>
        <tbody>
          ${page.useCases.map(u => `<tr><td>${escapeHtml(u.scenario)}</td><td>${escapeHtml(u.pain)}</td><td>${escapeHtml(u.solution)}</td></tr>`).join('')}
        </tbody>
      </table>
    </section>` : ''}

    <section class="intent-band" aria-label="Paid workflow probes">
      <button type="button" data-intent="batch">Batch conversion</button>
      <button type="button" data-intent="validation">QuickBooks import validation report</button>
      <button type="button" data-intent="templates">Saved client templates</button>
      <form id="intentForm" class="intent-form" name="waitlist" method="POST" data-netlify="true">
        <input type="hidden" name="form-name" value="waitlist" />
        <input type="hidden" id="intentInterest" name="interest" value="workflow" />
        <label>
          Email
          <input type="email" name="email" autocomplete="email" placeholder="you@example.com" required />
        </label>
        <button type="submit" class="primary">Join waitlist</button>
      </form>
    </section>

    <section class="content-band">
      <h2>${page.copyTitle}</h2>
      <p>${page.copy}</p>
      <p>The generated QBO uses a borrowed supported bank identifier by default. This is a compatibility technique used by existing converter tools, but it is not an Intuit endorsement or sponsorship.</p>
    </section>

    ${page.feedback ? `
    <section class="feedback-band" aria-label="Feedback">
      <h2>Having trouble with your OFX file?</h2>
      <p>Tell us what happened — real bank formats help us fix the tool. Please remove sensitive data before sharing.</p>
      <ul class="feedback-qs">
        <li>What bank exported this OFX file?</li>
        <li>QuickBooks Desktop or Online?</li>
        <li>What error did you get?</li>
        <li>Did the converted QBO import successfully?</li>
      </ul>
      <a class="button" id="feedbackLink" href="#">Send a sample or describe the issue</a>
    </section>` : ''}
  </main>

  <footer>
    <span>ImportCheck</span>
    <a href="terms.html">Terms</a>
    <a href="privacy.html">Privacy</a>
  </footer>
`;

const els = {
  fileInput: document.querySelector('#fileInput'),
  fileLabel: document.querySelector('#fileLabel'),
  pasteInput: document.querySelector('#pasteInput'),
  csvMapping: document.querySelector('#csvMapping'),
  accountType: document.querySelector('#accountType'),
  bankIdField: document.querySelector('#bankIdField'),
  bankId: document.querySelector('#bankId'),
  acctId: document.querySelector('#acctId'),
  currency: document.querySelector('#currency'),
  intuBid: document.querySelector('#intuBid'),
  convertButton: document.querySelector('#convertButton'),
  sampleButton: document.querySelector('#sampleButton'),
  errorBox: document.querySelector('#errorBox'),
  ackInput: document.querySelector('#ackInput'),
  downloadQbo: document.querySelector('#downloadQbo'),
  downloadReport: document.querySelector('#downloadReport'),
};

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('[data-mode]').forEach(button => {
    button.classList.toggle('active', button.dataset.mode === mode);
    button.setAttribute('aria-selected', String(button.dataset.mode === mode));
  });
  els.csvMapping.classList.toggle('hidden', mode !== 'csv');
  els.fileInput.accept = mode === 'csv' ? '.csv,text/csv' : '.ofx,.qfx,.qbo,text/plain';
  renderCsvMapping();
}

function setError(message) {
  els.errorBox.textContent = message || '';
}

function accountOptions() {
  const accountType = els.accountType.value;
  if (accountType === 'CREDITCARD') {
    return { kind: 'creditcard', acctId: els.acctId.value.trim() || '0001', acctType: 'CREDITCARD' };
  }
  return {
    kind: 'bank',
    bankId: els.bankId.value.trim() || '000000000',
    acctId: els.acctId.value.trim() || '0001',
    acctType: accountType,
  };
}

function renderCsvMapping() {
  if (state.mode !== 'csv' || !state.csvHeaders.length) {
    els.csvMapping.innerHTML = '';
    return;
  }
  let detected = {};
  try {
    detected = detectCsvMapping(state.csvHeaders);
  } catch {
    detected = {};
  }
  const fields = [
    ['date', 'Date'],
    ['description', 'Description'],
    ['amount', 'Amount'],
    ['debit', 'Debit'],
    ['credit', 'Credit'],
    ['balance', 'Balance'],
    ['fitid', 'Transaction ID'],
  ];
  els.csvMapping.innerHTML = `
    <h3>CSV columns</h3>
    <div class="mapping-grid">
      ${fields
        .map(([key, label]) => {
          const options = ['']
            .concat(state.csvHeaders)
            .map(header => `<option value="${escapeHtml(header)}" ${detected[key] === header ? 'selected' : ''}>${header || 'Ignore'}</option>`)
            .join('');
          return `<label>${label}<select data-map="${key}">${options}</select></label>`;
        })
        .join('')}
    </div>
  `;
}

function currentMapping() {
  if (state.mode !== 'csv') return undefined;
  const mapping = {};
  document.querySelectorAll('[data-map]').forEach(select => {
    if (select.value) mapping[select.dataset.map] = select.value;
  });
  return mapping;
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function revokeDownloads() {
  if (state.qboUrl) URL.revokeObjectURL(state.qboUrl);
  if (state.reportUrl) URL.revokeObjectURL(state.reportUrl);
  state.qboUrl = '';
  state.reportUrl = '';
}

function updateDownloads(enabled) {
  const canDownload = enabled && els.ackInput.checked && state.result;
  [els.downloadQbo, els.downloadReport].forEach(link => {
    link.classList.toggle('disabled', !canDownload);
    link.setAttribute('aria-disabled', String(!canDownload));
    link.tabIndex = canDownload ? 0 : -1;
  });
  if (canDownload) {
    els.downloadQbo.href = state.qboUrl;
    els.downloadReport.href = state.reportUrl;
  } else {
    els.downloadQbo.removeAttribute('href');
    els.downloadReport.removeAttribute('href');
  }
}

function renderReport(result) {
  const { report } = result;
  document.querySelector('#reportState').textContent = 'Ready for review';
  document.querySelector('#metricCount').textContent = String(report.transactionCount);
  document.querySelector('#metricDebits').textContent = formatCents(report.debitCents);
  document.querySelector('#metricCredits').textContent = formatCents(report.creditCents);
  document.querySelector('#metricNet').textContent = formatCents(report.netCents);
  document.querySelector('#metricDates').textContent = `${report.dateStart} to ${report.dateEnd}`;
  document.querySelector('#metricBalance').textContent =
    report.balanceStatus === 'verified'
      ? `Verified ${formatCents(report.endingBalanceCents)}`
      : report.balanceStatus === 'reported'
        ? `Reported ${formatCents(report.endingBalanceCents)}`
        : report.balanceStatus === 'discrepancy'
          ? 'Discrepancy'
          : 'Not available';

  const warnings = document.querySelector('#warnings');
  warnings.innerHTML = report.warnings.length
    ? `<h3>Warnings</h3><ul>${report.warnings.map(warning => `<li>${escapeHtml(warning.message)}</li>`).join('')}</ul>`
    : '<p>No warnings detected from available fields.</p>';
}

function reportPayload(result) {
  return JSON.stringify(
    {
      sourceFile: state.fileName || 'pasted-text',
      mode: state.mode,
      report: result.report,
      generatedBy: 'ImportCheck browser MVP',
      disclaimer: 'Conversion report only; verify converted data before accounting, tax, or financial use.',
    },
    null,
    2,
  );
}

function convert() {
  setError('');
  const text = els.pasteInput.value.trim() || state.fileText.trim();
  if (!text) {
    setError('Choose a file or paste source text first.');
    return;
  }

  try {
    const options = {
      intuBid: els.intuBid.value.trim(),
      currency: els.currency.value.trim().toUpperCase() || 'USD',
      account: accountOptions(),
      mapping: currentMapping(),
    };
    const result =
      state.mode === 'csv' ? convertCsvTextToQbo(text, options) : convertOfxTextToQbo(text, options);
    state.result = result;
    revokeDownloads();
    state.qboUrl = URL.createObjectURL(new Blob([result.qbo], { type: 'application/x-qbo' }));
    state.reportUrl = URL.createObjectURL(new Blob([reportPayload(result)], { type: 'application/json' }));
    const base = (state.fileName || `${state.mode}-converted`).replace(/\.[^.]+$/, '');
    els.downloadQbo.download = `${base}.qbo`;
    els.downloadReport.download = `${base}-conversion-report.json`;
    els.ackInput.checked = false;
    renderReport(result);
    updateDownloads(true);
  } catch (error) {
    state.result = null;
    updateDownloads(false);
    setError(error.message);
  }
}

async function handleTextChange(text, fileName = '') {
  state.fileText = text;
  state.fileName = fileName;
  els.fileLabel.textContent = fileName || 'Pasted source text';
  if (state.mode === 'csv') {
    try {
      state.csvHeaders = parseCsv(text).headers;
    } catch {
      state.csvHeaders = [];
    }
    renderCsvMapping();
  }
}

document.querySelectorAll('[data-mode]').forEach(button => {
  button.addEventListener('click', () => setMode(button.dataset.mode));
});

els.fileInput.addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  await handleTextChange(text, file.name);
  els.pasteInput.value = text;
});

els.pasteInput.addEventListener('input', () => handleTextChange(els.pasteInput.value));
els.convertButton.addEventListener('click', convert);
els.ackInput.addEventListener('change', () => updateDownloads(true));
els.accountType.addEventListener('change', () => {
  els.bankIdField.classList.toggle('hidden', els.accountType.value === 'CREDITCARD');
});

els.sampleButton.addEventListener('click', async () => {
  const sample = state.mode === 'csv'
    ? 'Date,Description,Debit,Credit,Balance\n2026-01-15,STARBUCKS,5.75,,1250.30\n2026-01-16,PAYROLL,,2000.00,3250.30'
    : await fetch('fixtures/sample-checking.ofx').then(response => response.text());
  els.pasteInput.value = sample;
  await handleTextChange(sample, state.mode === 'csv' ? 'sample.csv' : 'sample-checking.ofx');
});

document.querySelectorAll('[data-intent]').forEach(button => {
  button.addEventListener('click', () => {
    const key = `importcheck:intent:${button.dataset.intent}`;
    localStorage.setItem(key, String(Number(localStorage.getItem(key) || '0') + 1));
    document.querySelector('#intentInterest').value = button.dataset.intent;
    document.querySelector('#intentForm').classList.add('visible');
  });
});

const feedbackLink = document.querySelector('#feedbackLink');
if (feedbackLink) {
  const subject = encodeURIComponent('ImportCheck — OFX conversion issue');
  const body = encodeURIComponent(
    'Please remove sensitive data before sharing.\n\n' +
      '1. What bank exported this OFX file?\n\n' +
      '2. QuickBooks Desktop or Online?\n\n' +
      '3. What error did you get?\n\n' +
      '4. Did the converted QBO import successfully?\n',
  );
  feedbackLink.href = `mailto:${FEEDBACK_EMAIL}?subject=${subject}&body=${body}`;
}

setMode(state.mode);
