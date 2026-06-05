const DEFAULT_INTU_BID = '3000';
const DEFAULT_CURRENCY = 'USD';

const HEADER_ALIASES = {
  date: ['date', 'posteddate', 'postdate', 'transactiondate', 'transdate'],
  description: ['description', 'desc', 'name', 'payee', 'memo', 'details', 'transactiondescription'],
  amount: ['amount', 'transactionamount', 'amt'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'charge', 'charges', 'spent'],
  credit: ['credit', 'deposit', 'deposits', 'payment', 'payments', 'received'],
  balance: ['balance', 'runningbalance', 'ledgerbalance'],
  fitid: ['fitid', 'id', 'transactionid', 'reference', 'ref'],
};

function tag(block, name) {
  const match = block.match(new RegExp(`<${escapeRegExp(name)}>([^<\\r\\n]*)`, 'i'));
  return match ? decodeEntities(match[1].trim()) : '';
}

function allBlocks(text, name) {
  return [...text.matchAll(new RegExp(`<${escapeRegExp(name)}>([\\s\\S]*?)<\\/${escapeRegExp(name)}>`, 'gi'))].map(
    match => match[1],
  );
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeEntities(value) {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function escapeOfx(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function parseMoneyToCents(value) {
  const original = String(value ?? '').trim();
  if (!original) throw new Error('Missing amount');

  let text = original.replace(/[$,\s]/g, '');
  let negative = false;
  if (/^\(.+\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }
  if (!/^\d*(\.\d{0,2})?$/.test(text) || text === '' || text === '.') {
    throw new Error(`Invalid money amount: ${original}`);
  }

  const [wholeRaw, centsRaw = ''] = text.split('.');
  const whole = Number.parseInt(wholeRaw || '0', 10);
  const cents = Number.parseInt(centsRaw.padEnd(2, '0') || '0', 10);
  const total = whole * 100 + cents;
  return negative ? -total : total;
}

function centsToMoney(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function date8(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 8) throw new Error(`Invalid date: ${value}`);
  return digits.slice(0, 8);
}

function qboDate(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 8) throw new Error(`Invalid date: ${value}`);
  if (digits.length >= 14) return `${digits.slice(0, 14)}.000`;
  return `${digits.slice(0, 8)}120000.000`;
}

function inferType(amountCents, sourceType = '') {
  const normalized = sourceType.trim().toUpperCase();
  if (normalized) return normalized;
  return amountCents < 0 ? 'DEBIT' : 'CREDIT';
}

export function parseOfx(text) {
  const bankAccountBlock = text.match(/<BANKACCTFROM>([\s\S]*?)<\/BANKACCTFROM>/i)?.[1] ?? '';
  const creditAccountBlock = text.match(/<CCACCTFROM>([\s\S]*?)<\/CCACCTFROM>/i)?.[1] ?? '';
  const kind = creditAccountBlock ? 'creditcard' : 'bank';
  const accountBlock = creditAccountBlock || bankAccountBlock;
  if (!accountBlock) throw new Error('Could not find an OFX account block');

  const account =
    kind === 'creditcard'
      ? { kind, acctId: tag(accountBlock, 'ACCTID'), acctType: 'CREDITCARD' }
      : {
          kind,
          bankId: tag(accountBlock, 'BANKID'),
          acctId: tag(accountBlock, 'ACCTID'),
          acctType: tag(accountBlock, 'ACCTTYPE') || 'CHECKING',
        };

  if (!account.acctId) throw new Error('OFX account id is missing');
  if (kind === 'bank' && !account.bankId) throw new Error('OFX bank id is missing');

  const transactions = allBlocks(text, 'STMTTRN').map(block => ({
    type: tag(block, 'TRNTYPE'),
    datePosted: tag(block, 'DTPOSTED'),
    amount: tag(block, 'TRNAMT'),
    fitid: tag(block, 'FITID'),
    name: tag(block, 'NAME') || tag(block, 'PAYEE') || tag(block, 'MEMO') || 'Transaction',
    memo: tag(block, 'MEMO'),
    checknum: tag(block, 'CHECKNUM'),
  }));
  if (!transactions.length) throw new Error('OFX file does not contain transactions');

  const ledgerBlock = text.match(/<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i)?.[1] ?? '';
  const ledgerBalance = ledgerBlock
    ? { amount: tag(ledgerBlock, 'BALAMT'), dateAsOf: tag(ledgerBlock, 'DTASOF') }
    : null;

  return {
    source: 'ofx',
    currency: tag(text, 'CURDEF') || DEFAULT_CURRENCY,
    account,
    transactions,
    ledgerBalance,
    rowWarnings: [],
  };
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell);
      if (row.some(value => value.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some(value => value.trim() !== '')) rows.push(row);
  if (rows.length < 2) throw new Error('CSV must include a header row and at least one transaction row');

  const headers = rows[0].map(value => value.trim());
  const records = rows.slice(1).map(values => {
    const record = {};
    headers.forEach((header, index) => {
      record[header] = values[index]?.trim() ?? '';
    });
    return record;
  });

  return { headers, records };
}

function normalizeHeader(header) {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findHeader(headers, aliases) {
  const normalized = new Map(headers.map(header => [normalizeHeader(header), header]));
  for (const alias of aliases) {
    if (normalized.has(alias)) return normalized.get(alias);
  }
  return '';
}

export function detectCsvMapping(headers) {
  const mapped = {
    date: findHeader(headers, HEADER_ALIASES.date),
    description: findHeader(headers, HEADER_ALIASES.description),
    amount: findHeader(headers, HEADER_ALIASES.amount),
    debit: findHeader(headers, HEADER_ALIASES.debit),
    credit: findHeader(headers, HEADER_ALIASES.credit),
    balance: findHeader(headers, HEADER_ALIASES.balance),
    fitid: findHeader(headers, HEADER_ALIASES.fitid),
  };

  if (!mapped.date) throw new Error('Could not detect a date column');
  if (!mapped.amount && !(mapped.debit || mapped.credit)) {
    throw new Error('Could not detect an amount column');
  }
  if (!mapped.description) throw new Error('Could not detect a description, name, payee, or memo column');
  return mapped;
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function stableFitId(parts, index) {
  return `WEB${hashString(`${parts.join('|')}|${index}`).toString(36).toUpperCase()}`;
}

function parseCsvTransactions(csv, options) {
  const mapped = options.mapping ?? detectCsvMapping(csv.headers);
  const warnings = [];
  let previousBalance = null;

  const transactions = csv.records.map((record, index) => {
    const rowNumber = index + 2;
    const posted = record[mapped.date];
    const name = record[mapped.description]?.trim();
    if (!name) throw new Error(`Row ${rowNumber} is missing a description`);

    let amountCents;
    if (mapped.amount && record[mapped.amount]) {
      amountCents = parseMoneyToCents(record[mapped.amount]);
    } else {
      const debitCents = mapped.debit && record[mapped.debit] ? parseMoneyToCents(record[mapped.debit]) : 0;
      const creditCents = mapped.credit && record[mapped.credit] ? parseMoneyToCents(record[mapped.credit]) : 0;
      if (debitCents && creditCents) throw new Error(`Row ${rowNumber} has both debit and credit values`);
      if (!debitCents && !creditCents) throw new Error(`Row ${rowNumber} is missing an amount`);
      amountCents = creditCents || -Math.abs(debitCents);
    }

    const balanceRaw = mapped.balance ? record[mapped.balance] : '';
    const balanceCents = balanceRaw ? parseMoneyToCents(balanceRaw) : null;
    if (previousBalance !== null && balanceCents !== null && previousBalance + amountCents !== balanceCents) {
      warnings.push({
        row: rowNumber,
        type: 'balance_discrepancy',
        message: `Running balance does not reconcile on row ${rowNumber}`,
      });
    }
    if (balanceCents !== null) previousBalance = balanceCents;

    const fitid =
      mapped.fitid && record[mapped.fitid]
        ? record[mapped.fitid].trim()
        : stableFitId([date8(posted), centsToMoney(amountCents), name], index);

    return {
      type: inferType(amountCents),
      datePosted: date8(posted),
      amount: centsToMoney(amountCents),
      fitid,
      name,
      memo: name,
      checknum: '',
      balanceCents,
    };
  });

  return {
    source: 'csv',
    currency: options.currency || DEFAULT_CURRENCY,
    account: options.account,
    transactions,
    ledgerBalance:
      previousBalance !== null
        ? { amount: centsToMoney(previousBalance), dateAsOf: transactions.at(-1)?.datePosted ?? '' }
        : null,
    rowWarnings: warnings,
  };
}

function validateParsed(parsed) {
  if (!parsed.account) throw new Error('Account information is required');
  if (!parsed.transactions?.length) throw new Error('At least one transaction is required');

  const seen = new Set();
  const warnings = [...(parsed.rowWarnings ?? [])];
  const transactions = parsed.transactions.map((txn, index) => {
    const row = index + 1;
    const amountCents = parseMoneyToCents(txn.amount);
    const fitid = txn.fitid?.trim() || stableFitId([date8(txn.datePosted), centsToMoney(amountCents), txn.name], index);
    if (!txn.fitid?.trim()) {
      warnings.push({ row, type: 'fitid_generated', message: `Generated stable FITID for transaction ${row}` });
    }
    if (seen.has(fitid)) throw new Error(`Duplicate FITID detected: ${fitid}`);
    seen.add(fitid);
    if (!txn.name?.trim()) throw new Error(`Transaction ${row} is missing a name or memo`);
    if (txn.name.length > 64) {
      warnings.push({ row, type: 'long_payee', message: `Payee is longer than 64 characters on transaction ${row}` });
    }

    return {
      ...txn,
      amount: centsToMoney(amountCents),
      amountCents,
      datePosted: date8(txn.datePosted),
      fitid,
      type: inferType(amountCents, txn.type),
    };
  });

  return { ...parsed, transactions, warnings };
}

function reportFor(parsed) {
  let creditCents = 0;
  let debitCents = 0;
  const dates = parsed.transactions.map(txn => date8(txn.datePosted)).sort();
  for (const txn of parsed.transactions) {
    if (txn.amountCents >= 0) creditCents += txn.amountCents;
    else debitCents += Math.abs(txn.amountCents);
  }

  const endingBalanceCents = parsed.ledgerBalance?.amount ? parseMoneyToCents(parsed.ledgerBalance.amount) : null;
  const balanceWarnings = (parsed.warnings ?? []).filter(warning => warning.type === 'balance_discrepancy');

  return {
    source: parsed.source,
    generatedAt: new Date().toISOString(),
    transactionCount: parsed.transactions.length,
    dateStart: dates[0],
    dateEnd: dates.at(-1),
    debitCents,
    creditCents,
    netCents: creditCents - debitCents,
    endingBalanceCents,
    balanceStatus:
      balanceWarnings.length > 0 ? 'discrepancy' : endingBalanceCents === null ? 'not_available' : parsed.source === 'csv' ? 'verified' : 'reported',
    warnings: parsed.warnings ?? [],
  };
}

export function generateQbo(input, options = {}) {
  const parsed = validateParsed(input);
  const intuBid = String(options.intuBid || DEFAULT_INTU_BID).trim();
  if (!/^\d{3,10}$/.test(intuBid)) throw new Error('INTU.BID must be a 3-10 digit supported bank id');

  const nl = options.lineEnding || '\r\n';
  const currency = parsed.currency || DEFAULT_CURRENCY;
  const dates = parsed.transactions.map(txn => date8(txn.datePosted)).sort();
  const start = dates[0];
  const end = dates.at(-1);
  const serverDate = qboDate(end);
  const ledgerAmount =
    parsed.ledgerBalance?.amount ||
    parsed.transactions.findLast?.(txn => txn.balanceCents !== null && txn.balanceCents !== undefined)?.balanceCents;

  const header = [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'SECURITY:NONE',
    'ENCODING:USASCII',
    'CHARSET:1252',
    'COMPRESSION:NONE',
    'OLDFILEUID:NONE',
    'NEWFILEUID:NONE',
    '',
  ];

  const signon = [
    '<SIGNONMSGSRSV1>',
    '<SONRS>',
    '<STATUS><CODE>0<SEVERITY>INFO</STATUS>',
    `<DTSERVER>${serverDate}`,
    '<LANGUAGE>ENG',
    `<FI><ORG>WEB CONNECT<FID>${intuBid}</FI>`,
    `<INTU.BID>${intuBid}`,
    '</SONRS>',
    '</SIGNONMSGSRSV1>',
  ];

  const transactionLines = parsed.transactions.flatMap(txn => [
    '<STMTTRN>',
    `<TRNTYPE>${escapeOfx(txn.type)}`,
    `<DTPOSTED>${qboDate(txn.datePosted)}`,
    `<TRNAMT>${txn.amount}`,
    `<FITID>${escapeOfx(txn.fitid)}`,
    txn.checknum ? `<CHECKNUM>${escapeOfx(txn.checknum)}` : '',
    `<NAME>${escapeOfx(txn.name)}`,
    txn.memo ? `<MEMO>${escapeOfx(txn.memo)}` : '',
    '</STMTTRN>',
  ]).filter(Boolean);

  const ledgerLines =
    ledgerAmount !== null && ledgerAmount !== undefined
      ? ['<LEDGERBAL>', `<BALAMT>${typeof ledgerAmount === 'number' ? centsToMoney(ledgerAmount) : ledgerAmount}`, `<DTASOF>${qboDate(end)}`, '</LEDGERBAL>']
      : [];

  const body =
    parsed.account.kind === 'creditcard'
      ? [
          '<CREDITCARDMSGSRSV1>',
          '<CCSTMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>',
          '<CCSTMTRS>',
          `<CURDEF>${escapeOfx(currency)}`,
          `<CCACCTFROM><ACCTID>${escapeOfx(parsed.account.acctId)}</CCACCTFROM>`,
          `<BANKTRANLIST><DTSTART>${qboDate(start)}<DTEND>${qboDate(end)}`,
          ...transactionLines,
          '</BANKTRANLIST>',
          ...ledgerLines,
          '</CCSTMTRS></CCSTMTTRNRS>',
          '</CREDITCARDMSGSRSV1>',
        ]
      : [
          '<BANKMSGSRSV1>',
          '<STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>',
          '<STMTRS>',
          `<CURDEF>${escapeOfx(currency)}`,
          `<BANKACCTFROM><BANKID>${escapeOfx(parsed.account.bankId)}<ACCTID>${escapeOfx(parsed.account.acctId)}<ACCTTYPE>${escapeOfx(parsed.account.acctType || 'CHECKING')}</BANKACCTFROM>`,
          `<BANKTRANLIST><DTSTART>${qboDate(start)}<DTEND>${qboDate(end)}`,
          ...transactionLines,
          '</BANKTRANLIST>',
          ...ledgerLines,
          '</STMTRS></STMTTRNRS>',
          '</BANKMSGSRSV1>',
        ];

  const qbo = [...header, '<OFX>', ...signon, ...body, '</OFX>', ''].join(nl);
  return { qbo, report: reportFor(parsed), parsed };
}

export function convertOfxTextToQbo(text, options = {}) {
  return generateQbo(parseOfx(text), options);
}

export function convertCsvTextToQbo(text, options = {}) {
  const account = options.account ?? { kind: 'bank', bankId: '000000000', acctId: '0001', acctType: 'CHECKING' };
  const parsed = parseCsvTransactions(parseCsv(text), { ...options, account });
  return generateQbo(parsed, options);
}

export function formatCents(cents) {
  if (cents === null || cents === undefined) return 'N/A';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
}
