const OpsSheets = (() => {
  const RUNTIME_SOURCE_OVERRIDES = window.OPS_CENTER_SOURCE_OVERRIDES || {};
  const WORKBOOK_PUBLISHED_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vTUQ5bqosxRzkSWO_xPAp6EauqGTV01N0meOZekSRzW93Z3DbPGbU4xpFnrvAgH4QhQF5QZHi7wp1-r/pubhtml';
  const WORKBOOK_CSV_BASE = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vTUQ5bqosxRzkSWO_xPAp6EauqGTV01N0meOZekSRzW93Z3DbPGbU4xpFnrvAgH4QhQF5QZHi7wp1-r/pub';
  const HUBSTAFF_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vS_vAhUif2Bnpaq9VoMpMppGyxXVbKmU7uKI8pUL7UIrOsjfQ2n3hQ-qt_m__6SI1z_2bHh3tR692vz/pub?gid=861294478&single=true&output=csv';
  const AGING_FEED_SHEET_ID = '1h74oPL3cgiKVlowMNE-w8wpVbkt-Jj3pcAjShOpA67M';
  const AGING_FEED_URL = `https://docs.google.com/spreadsheets/d/${AGING_FEED_SHEET_ID}/edit`;
  const AGING_ENABLED = false;
  const FETCH_TIMEOUT_MS = 10000;

  const TAB_CONFIG = [
    { id: 'candidatePool', label: 'Candidate Pool', sheetName: 'Sheet1', gid: '0' },
    { id: 'interviews', label: 'Interview Tracker', sheetName: 'Sheet3', gid: '516627695' },
    { id: 'finalHires', label: 'Final Sheet', sheetName: 'Final Sheet', gid: '1249804960' },
    { id: 'currentWorkforce', label: 'Current Workforce', sheetName: 'Current Work force', gid: '1575031700' },
    { id: 'resumePool', label: 'Resume Pool', sheetName: 'Resume Pool', gid: '624754739' },
    { id: 'newHiring', label: 'LinkedIn Hiring', sheetName: 'New Hiring', gid: '1396856298' },
  ];
  const AGING_TAB_CONFIG = [
    { id: 'insuranceAging', label: 'Insurance Aging', sheetName: 'Insurance Aging' },
    { id: 'patientAging', label: 'Patient Aging', sheetName: 'Patient Aging' },
  ];

  function buildCsvUrl(gid, csvBase = WORKBOOK_CSV_BASE) {
    return `${csvBase}?gid=${gid}&single=true&output=csv`;
  }

  function buildSheetCsvUrl(sheetId, sheetName) {
    return `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;
  }

  function getPrimaryWorkbookSheetId() {
    return cleanText(
      RUNTIME_SOURCE_OVERRIDES.primaryWorkbookSheetId
      || RUNTIME_SOURCE_OVERRIDES.primarySheetId
      || ''
    );
  }

  function getTabOverrideUrl(tab) {
    return cleanText(
      RUNTIME_SOURCE_OVERRIDES[tab.id]
      || RUNTIME_SOURCE_OVERRIDES[tab.sheetName]
      || ''
    );
  }

  function resolvePrimaryTabCsvUrl(tab) {
    const overrideUrl = getTabOverrideUrl(tab);
    if (overrideUrl) return overrideUrl;

    const primaryWorkbookSheetId = getPrimaryWorkbookSheetId();
    if (primaryWorkbookSheetId) {
      return buildSheetCsvUrl(primaryWorkbookSheetId, tab.sheetName);
    }

    return buildCsvUrl(tab.gid, tab.csvBase);
  }

  // RFC 4180-style parser: quoted fields may contain commas, escaped quotes
  // ("") and line breaks. The hiring sheet's Comments cells are multi-line,
  // so splitting on newlines first would shred rows.
  function parseCSVRecords(text) {
    const source = String(text || '');
    const records = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < source.length; i += 1) {
      const char = source[i];
      if (inQuotes) {
        if (char === '"') {
          if (source[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += char;
        }
      } else if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        row.push(field);
        field = '';
      } else if (char === '\n' || char === '\r') {
        if (char === '\r' && source[i + 1] === '\n') i += 1;
        row.push(field);
        records.push(row);
        row = [];
        field = '';
      } else {
        field += char;
      }
    }

    if (field.length || row.length) {
      row.push(field);
      records.push(row);
    }

    return records.filter((record) => record.some((value) => String(value).trim().length));
  }

  function parseCSVRow(line) {
    return parseCSVRecords(line)[0] || [];
  }

  function parseCSV(text) {
    const records = parseCSVRecords(text);
    if (!records.length) return [];

    const headers = records[0].map((header) => header.trim());
    return records.slice(1).map((values) => headers.reduce((row, header, index) => {
      if (!header) return row;
      row[header] = (values[index] || '').trim();
      return row;
    }, {}));
  }

  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function parseDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function parseRate(value) {
    const match = String(value || '').match(/\$?\s*([0-9]+(?:\.[0-9]+)?)/);
    return match ? Number(match[1]) : null;
  }

  function parseAmount(value) {
    const raw = String(value || '').trim();
    if (!raw) return 0;
    const negative = /^\(.*\)$/.test(raw) || raw.startsWith('-');
    const normalized = raw.replace(/[$,%\s,()]/g, '');
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return 0;
    return negative ? -Math.abs(parsed) : parsed;
  }

  function uniq(values) {
    return [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
  }

  async function fetchCsvText(url) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}cachebust=${Date.now()}`, {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.text();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], cell = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i], n = text[i+1];
      if (inQ) {
        if (c === '"' && n === '"') { cell += '"'; i++; }
        else if (c === '"') { inQ = false; }
        else { cell += c; }
      } else {
        if (c === '"') inQ = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\r') {}
        else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else cell += c;
      }
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  async function fetchCsv(url) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}cachebust=${Date.now()}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      const matrix = parseCsv(text);
      if (!matrix.length) return [];
      const headers = matrix[0].map(h => String(h || '').trim());
      return matrix.slice(1)
        .filter(r => r && r.some(c => c && String(c).trim()))
        .map(r => {
          const obj = {};
          headers.forEach((h, i) => { obj[h] = r[i] != null ? r[i] : ''; });
          return obj;
        });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function fetchJson(url) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}cachebust=${Date.now()}`, {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.json();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function cacheKey(tabId) {
    return `opscenter-cache-${tabId}`;
  }

  async function loadTab(tab) {
    const csvUrl = resolvePrimaryTabCsvUrl(tab);
    const meta = {
      id: tab.id,
      label: tab.label,
      sheetName: tab.sheetName,
      gid: tab.gid,
      csvUrl,
      source: 'live',
      ok: true,
      error: null,
      rowCount: 0,
    };

    if (!csvUrl || /^disabled$/i.test(csvUrl)) {
      meta.source = 'disabled';
      meta.ok = false;
      meta.error = 'This source is intentionally disabled until a safe public feed is mapped.';
      return { rows: [], meta };
    }

    try {
      const text = await fetchCsvText(csvUrl);
      const rows = parseCSV(text);
      localStorage.setItem(cacheKey(tab.id), JSON.stringify(rows));
      meta.rowCount = rows.length;
      return { rows, meta };
    } catch (error) {
      const cached = localStorage.getItem(cacheKey(tab.id));
      if (cached) {
        const rows = JSON.parse(cached);
        meta.source = 'cache';
        meta.ok = true;
        meta.error = cleanText(error.message || 'Unknown live fetch failure');
        meta.rowCount = rows.length;
        return { rows, meta };
      }

      meta.source = 'unavailable';
      meta.ok = false;
      meta.error = cleanText(error.message || 'Unable to load tab');
      return { rows: [], meta };
    }
  }

  async function loadAgingTab(tab) {
    const csvUrl = buildSheetCsvUrl(AGING_FEED_SHEET_ID, tab.sheetName);
    const meta = {
      id: tab.id,
      label: tab.label,
      sheetName: tab.sheetName,
      csvUrl,
      source: 'live',
      ok: true,
      error: null,
      rowCount: 0,
    };

    try {
      const text = await fetchCsvText(csvUrl);
      const rows = parseCsv(text);
      localStorage.setItem(cacheKey(`aging-${tab.id}`), JSON.stringify(rows));
      meta.rowCount = rows.length;
      return { rows, meta };
    } catch (error) {
      const cached = localStorage.getItem(cacheKey(`aging-${tab.id}`));
      if (cached) {
        const rows = JSON.parse(cached);
        meta.source = 'cache';
        meta.ok = true;
        meta.error = cleanText(error.message || 'Unknown aging-feed fetch failure');
        meta.rowCount = rows.length;
        return { rows, meta };
      }

      meta.source = 'unavailable';
      meta.ok = false;
      meta.error = cleanText(error.message || 'Unable to load aging feed tab');
      return { rows: [], meta };
    }
  }

  function normalizeCandidatePoolRow(row) {
    return {
      name: cleanText(row.Name),
      address: cleanText(row.Address),
      contact: cleanText(row['Contact/Email']),
      title: cleanText(row.Title),
      comments: cleanText(row.Comments),
      stateLicense: cleanText(row['state license']),
      rawStatus: cleanText(row[''] || row.Status),
      source: 'Candidate Pool',
    };
  }

  function normalizeInterviewRow(row) {
    return {
      name: cleanText(row['Candidate Name']),
      position: cleanText(row.Position),
      state: cleanText(row.State),
      phase: cleanText(row['Interview phase']),
      scheduledTime: cleanText(row['Scheduled time']),
      dateLabel: cleanText(row.Date),
      date: parseDate(row.Date),
      status: cleanText(row.Status),
      notes: cleanText(row.Notes),
      source: 'Interview Tracker',
    };
  }

  function normalizeFinalHireRow(row) {
    return {
      serial: cleanText(row['SR.']),
      name: cleanText(row.Name),
      title: cleanText(row.Title),
      states: cleanText(row.States),
      workingHours: cleanText(row['Working Hours']),
      rateLabel: cleanText(row.Rate),
      rateValue: parseRate(row.Rate),
      comments: cleanText(row.Comments),
      source: 'Final Hires',
    };
  }

  function normalizeWorkforceRow(row) {
    return {
      providerName: cleanText(row['Provider Name']),
      futureLicense: cleanText(row['Future license']),
      licensedState: cleanText(row['Licensed state']),
      licenseNumber: cleanText(row['License Number']),
      specialty: cleanText(row.Speciality),
      contractType: cleanText(row['Contract Type']),
      // Optional: add a "License Expiration" column to the Current Workforce
      // sheet (date format YYYY-MM-DD or MM/DD/YYYY). When populated, the
      // alerts panel in Staff Metrics will surface licenses expiring within
      // 30/60/90 days. Missing values are silently tolerated.
      licenseExpirationLabel: cleanText(row['License Expiration'] || row['License Expiry'] || row['Expiration']),
      licenseExpiration: parseDate(row['License Expiration'] || row['License Expiry'] || row['Expiration']),
      source: 'Current Workforce',
    };
  }

  function normalizeResumePoolRow(row) {
    return {
      providerName: cleanText(row['Provider Name']),
      licensedState: cleanText(row['Licensed state']),
      licenseNumber: cleanText(row['License Number']),
      specialty: cleanText(row.Speciality),
      contractType: cleanText(row['Contract Type']),
      source: 'Resume Pool',
    };
  }

  // ---- New Hiring (LinkedIn Hiring Sheet) helpers -------------------------
  // The hiring feed is the "Linked in" tab of the LinkedIn Hiring Sheet.
  // Columns: Sr. · Candidate Name · Status · Licensed state · License Type ·
  // Resume · License 1 · Received License · Address · Interview Date ·
  // Date Contract Signed · Comments · Lisa Comments · Contract Status.
  // Rate, hours, age group and languages live as free text inside Comments,
  // so they are extracted below. The legacy "New Hiring" column names are
  // still accepted as fallbacks.

  const HIRING_STATUS_CANON = [
    [/onboard/i, 'Onboarded'],
    [/contract\s*signed/i, 'Contract Signed'],
    [/contract\s*sent/i, 'Contract Sent'],
    [/pending\s*contract/i, 'Pending Contract Signing'],
    [/interview/i, 'Interview Stage'],
    [/new\s*applicant/i, 'New Applicant'],
    [/no\s*response/i, 'No Response'],
    [/on\s*hold/i, 'On Hold'],
    [/not\s*proceed|not\s*selected|withdr|no[-\s]*show|declin|reject/i, 'Not Proceeding'],
  ];

  function normalizeHiringStatus(value) {
    const text = cleanText(value);
    if (!text) return '';
    const match = HIRING_STATUS_CANON.find(([pattern]) => pattern.test(text));
    return match ? match[1] : text;
  }

  function normalizeLicenseType(value) {
    const text = cleanText(value);
    if (!text) return '';
    const upper = text.toUpperCase();
    if (/\bPMHNP\b|\bNP\b|NURSE PRACT/.test(upper)) return 'PMHNP';
    if (/\bLCSWS?\b/.test(upper)) return 'LCSW';
    if (/\bACSW\b|\bASW\b/.test(upper)) return 'ACSW';
    if (/\bLPCC?\b/.test(upper)) return 'LPC';
    if (/\bLMFT\b/.test(upper)) return 'LMFT';
    if (/\bLMHC\b/.test(upper)) return 'LMHC';
    if (/\bMD\b|\bDO\b|PSYCHIATRIST|PHYSICIAN/.test(upper)) return 'MD';
    if (/PSYCHOLOG|\bPHD\b|\bPSYD\b/.test(upper)) return 'Psychologist';
    return text.split(/[\n,/]/)[0].trim();
  }

  function noteLines(...values) {
    return values
      .map((value) => String(value || ''))
      .join('\n')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function findNote(lines, pattern) {
    for (let i = 0; i < lines.length; i += 1) {
      const match = lines[i].match(pattern);
      if (match) return cleanText(match[1] !== undefined ? match[1] : match[0]);
    }
    return '';
  }

  function extractRate(lines) {
    // Prefer a dollar figure that sits next to the word "rate" ("agreed
    // rate: $100/hr", "Rate: $40/hr"), then any "$75H"-style figure that
    // reads as hourly. Ignore per-15-minute add-ons like "$30 15 minutes".
    const nearRate = findNote(lines, /rate[^$0-9\n]{0,25}\$?\s*([0-9]{2,3}(?:\.[0-9]+)?)/i);
    if (nearRate) return Number(nearRate);
    const hourly = findNote(lines, /\$\s*([0-9]{2,3}(?:\.[0-9]+)?)\s*(?:\/|per)?\s*(?:h\b|hr|hour)/i);
    if (hourly) return Number(hourly);
    const bare = findNote(lines, /^\$\s*([0-9]{2,3}(?:\.[0-9]+)?)\b/);
    return bare ? Number(bare) : null;
  }

  function extractHours(lines) {
    return findNote(lines, /hours?\s*(?:per\s*week|\/\s*week|\/\s*wk)?\s*[:\-]\s*(.+)$/i)
      || findNote(lines, /(?:^|[^$0-9])((?:up to\s*|more than\s*|over\s*)?[0-9]{1,2}(?:\s*[-\/]\s*[0-9]{1,2})?\s*(?:h\b|hrs?\b|hours?\b)[^,\n]*)/i);
  }

  function extractAgeGroup(lines) {
    return findNote(lines, /age\s*(?:group|range)?\s*[:\-]\s*(.+)$/i)
      || findNote(lines, /\b([0-9]{1,2}\s*(?:yrs?|years?)\s*(?:old)?\s*(?:and|&|\+)\s*(?:up|above|older)\b[^,\n]*)/i);
  }

  function extractLanguages(lines) {
    const spoken = findNote(lines, /(?:speaks?|languages?|fluent in)\s*[:\-]?\s*(.+)$/i);
    if (spoken) return spoken;
    const bilingual = findNote(lines, /\b(bilingual[^,\n]*)/i);
    if (!bilingual) return '';
    return /bilingual\s*[-:]?\s*no\b/i.test(bilingual) ? '' : bilingual;
  }

  function extractDea(lines) {
    // Keep just the clause around "DEA" so long narrative notes don't flood
    // the table cell.
    const dea = findNote(lines, /((?:[^\s.,;]+\s+){0,6}\bDEAs?\b(?:\s+[^\s.,;]+){0,6})/i);
    return dea ? dea.replace(/^["'\s-]+|["'\s-]+$/g, '') : '';
  }

  // Derive a credentialing stage from the contract/credentialing notes so the
  // credentialing pipeline, state scoring and issue queue keep working.
  // "cred[a-z]*" tolerates the spelling variants in the sheet
  // (credentialing / credntialing / credentaling).
  function deriveCredentialing(status, lines) {
    const text = lines.join(' ').toLowerCase();
    if (/onboard/.test(status.toLowerCase()) || /cred[a-z]*\s*(?:sheet\s*)?(?:complete|completed|done)\b|credentialed\b/.test(text)) {
      return 'Complete';
    }
    if (/cred[a-z]*\s*sheet\s*(?:re?ce?i?ved|recived|recieved|shared|returned|filled|submitted|completed)/.test(text)
      || /cred[a-z]*\s*(?:in\s*progress|started|submitted|in\s*process)/.test(text)) {
      return 'In progress — credentialing sheet received';
    }
    if (/cred[a-z]*\s*sheet\s*sent|cred[a-z]*\s*(?:sheet|form)\s*(?:to be|will be)\s*sent/.test(text)) {
      return 'Pending — credentialing sheet sent';
    }
    if (/contract\s*signed/.test(status.toLowerCase())) {
      return 'Pending — awaiting credentialing sheet';
    }
    return '';
  }

  function normalizeNewHiringRow(row) {
    const name = cleanText(getRowValueByAliases(row, ['Candidate Name', 'Name', 'Provider Name']));
    const status = normalizeHiringStatus(getRowValueByAliases(row, ['Status', 'Interview Status']));
    const comments = String(getRowValueByAliases(row, ['Comments', 'Notes']) || '');
    const lisaComments = String(getRowValueByAliases(row, ['Lisa Comments']) || '');
    const contractStatus = String(getRowValueByAliases(row, ['Contract Status']) || '');
    const commentLines = noteLines(comments);
    const allLines = noteLines(comments, lisaComments, contractStatus);

    // Look in Comments first, then fall back to Lisa's notes / Contract Status.
    const fromNotes = (extractor) => extractor(commentLines) || extractor(allLines);
    const explicitRate = cleanText(row.Rate);
    const rateValue = explicitRate ? parseRate(explicitRate) : fromNotes(extractRate);
    const rateLabel = explicitRate || (rateValue ? `$${rateValue}/hr` : '');

    return {
      name,
      resume: cleanText(row.Resume),
      state: cleanText(getRowValueByAliases(row, ['Licensed state', 'Licensed States', 'State', 'States'])),
      receivedLicense: cleanText(getRowValueByAliases(row, ['Received License'])),
      specialty: normalizeLicenseType(getRowValueByAliases(row, ['License Type', 'Specliality', 'Speciality', 'Specialty'])),
      ageGroup: cleanText(row['Age Group']) || fromNotes(extractAgeGroup),
      languages: cleanText(row.Languages) || fromNotes(extractLanguages),
      dea: cleanText(row.DEA) || extractDea(allLines),
      rateLabel,
      rateValue,
      totalExperience: cleanText(row['Total Exp']),
      hours: cleanText(row.Hours) || fromNotes(extractHours),
      interviewStatus: status,
      interviewDate: cleanText(getRowValueByAliases(row, ['Interview Date'])),
      contractSignedDate: cleanText(getRowValueByAliases(row, ['Date Contract Signed', 'Contract Signed'])),
      referralSource: cleanText(getRowValueByAliases(row, ['Referral Source', 'Source'])) || 'LinkedIn',
      credentialing: cleanText(getRowValueByAliases(row, ['Credentaling', 'Credentialing'])) || deriveCredentialing(status, allLines),
      contractStatus: cleanText(contractStatus),
      comments: cleanText(comments),
      source: 'New Hiring',
    };
  }

  function normalizeHubstaffRawRow(row) {
    return {
      employeeName: cleanText(row.employee_name),
      teamName: cleanText(row.team_name),
      dateLabel: cleanText(row.date),
      date: parseDate(row.date),
      trackedHours: Number(row.tracked_hours || 0),
      activityPercent: Number(row.activity_percent || 0),
      payRate: Number(row.pay_rate || 0),
      payrollEstimate: Number(row.payroll_estimate || 0),
      attendanceStatus: cleanText(row.attendance_status) || 'No flag',
      sourceUpdatedAt: parseDate(row.source_updated_at),
      sourceUpdatedAtLabel: cleanText(row.source_updated_at),
    };
  }

  function hubstaffJsonConfigured() {
    return HUBSTAFF_CSV_URL && !/[<>]/.test(HUBSTAFF_CSV_URL);
  }

  function splitStates(value) {
    return uniq(
      cleanText(value)
        .replace(/\bONLY\b/g, '')
        .split(/[,/]| and |\s{2,}/i)
        .map((part) => cleanText(part.replace(/\(.*?\)/g, '')))
        .map((part) => part.replace(/\.$/, ''))
        .filter((part) => part.length && part.length <= 24)
    );
  }

  function normalizeHeader(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  }

  function getRowValueByAliases(row, aliases) {
    const normalizedRow = Object.entries(row).reduce((acc, [key, value]) => {
      acc[normalizeHeader(key)] = value;
      return acc;
    }, {});
    for (let i = 0; i < aliases.length; i += 1) {
      const match = normalizedRow[normalizeHeader(aliases[i])];
      if (match !== undefined && cleanText(match) !== '') return match;
    }
    return '';
  }

  function normalizeAgingRow(row, sourceType) {
    const state = cleanText(getRowValueByAliases(row, ['state', 'location', 'region', 'market']));
    const monthLabel = cleanText(getRowValueByAliases(row, ['month', 'service month', 'post month', 'date', 'period'])) || 'Unspecified';
    const monthDate = parseDate(monthLabel);
    const current = parseAmount(getRowValueByAliases(row, ['current', '0-30', '0-30 days', '0to30']));
    const bucket31to60 = parseAmount(getRowValueByAliases(row, ['31-60', '31-60 days', '31to60']));
    const bucket61to90 = parseAmount(getRowValueByAliases(row, ['61-90', '61-90 days', '61to90']));
    const bucket91to120 = parseAmount(getRowValueByAliases(row, ['91-120', '91-120 days', '91to120']));
    const bucket120Plus = parseAmount(getRowValueByAliases(row, ['120+', '120 +', '120plus', '>120', '121+', 'over120']));
    const explicitTotal = parseAmount(getRowValueByAliases(row, ['total', 'total ar', 'balance', 'ending ar', 'amount']));
    const computedTotal = current + bucket31to60 + bucket61to90 + bucket91to120 + bucket120Plus;
    const total = explicitTotal || computedTotal;

    return {
      state: state || 'Unknown',
      monthLabel,
      monthDate,
      current,
      bucket31to60,
      bucket61to90,
      bucket91to120,
      bucket120Plus,
      over90: bucket91to120 + bucket120Plus,
      total,
      sourceType,
    };
  }

  function findLatestMonthLabel(values) {
    for (let index = values.length - 1; index >= 0; index -= 1) {
      const label = cleanText(values[index]);
      if (/[A-Za-z]{3,}\s+\d{4}/.test(label)) return label;
    }
    return 'Unspecified';
  }

  function parseInsuranceAgingMatrix(matrix) {
    if (!Array.isArray(matrix) || matrix.length < 3) return [];
    const rows = [];
    const monthRow = matrix[0] || [];
    const headerRow = matrix[1] || [];
    const blockStarts = [];

    headerRow.forEach((cell, index) => {
      if (cleanText(cell).toLowerCase() === 'state name') {
        blockStarts.push(index);
      }
    });

    blockStarts.forEach((startIndex) => {
      const monthLabel = findLatestMonthLabel(monthRow.slice(0, startIndex + 1));
      const monthDate = parseDate(monthLabel);
      for (let rowIndex = 2; rowIndex < matrix.length; rowIndex += 1) {
        const state = cleanText(matrix[rowIndex]?.[startIndex]);
        if (!state || /^total$/i.test(state)) continue;
        const current = parseAmount(matrix[rowIndex]?.[startIndex + 1]);
        const bucket31to60 = parseAmount(matrix[rowIndex]?.[startIndex + 2]);
        const bucket61to90 = parseAmount(matrix[rowIndex]?.[startIndex + 3]);
        const bucket90Plus = parseAmount(matrix[rowIndex]?.[startIndex + 4]);
        const total = parseAmount(matrix[rowIndex]?.[startIndex + 5]) || (current + bucket31to60 + bucket61to90 + bucket90Plus);
        if (!total && !current && !bucket31to60 && !bucket61to90 && !bucket90Plus) continue;
        rows.push({
          state,
          monthLabel,
          monthDate,
          current,
          bucket31to60,
          bucket61to90,
          bucket91to120: 0,
          bucket120Plus: bucket90Plus,
          over90: bucket90Plus,
          total,
          sourceType: 'Insurance AR',
        });
      }
    });

    return rows;
  }

  function parsePatientAgingMatrix(matrix) {
    if (!Array.isArray(matrix) || matrix.length < 3) return [];
    return matrix.slice(2)
      .map((row) => {
        const state = cleanText(row?.[1]);
        if (!state || /^total$/i.test(state) || /^as on /i.test(state)) return null;
        const numbers = row
          .slice(2)
          .map((value) => parseAmount(value))
          .filter((value) => Number.isFinite(value));
        if (!numbers.length) return null;
        const endingOutstanding = numbers[numbers.length - 1] || 0;
        const grossTotal = numbers.length >= 4 ? numbers[numbers.length - 4] : endingOutstanding;
        return {
          state,
          monthLabel: 'Current patient aging snapshot',
          monthDate: null,
          current: 0,
          bucket31to60: 0,
          bucket61to90: 0,
          bucket91to120: 0,
          bucket120Plus: 0,
          over90: 0,
          total: endingOutstanding || grossTotal,
          grossTotal,
          sourceType: 'Patient AR',
        };
      })
      .filter(Boolean);
  }

  function sortAgingRows(rows) {
    return rows.slice().sort((a, b) => {
      if (a.monthDate && b.monthDate) return b.monthDate - a.monthDate;
      if (a.monthDate) return -1;
      if (b.monthDate) return 1;
      return b.total - a.total || a.state.localeCompare(b.state);
    });
  }

  function buildAgingModel(rawTabs, sourceMeta) {
    const insuranceRows = sortAgingRows(parseInsuranceAgingMatrix(rawTabs.insuranceAging || []));
    const patientRows = sortAgingRows(parsePatientAgingMatrix(rawTabs.patientAging || []));
    const allRows = insuranceRows.concat(patientRows);

    const byState = Object.values(allRows.reduce((acc, row) => {
      const key = row.state || 'Unknown';
      if (!acc[key]) {
        acc[key] = {
          state: key,
          insuranceTotal: 0,
          patientTotal: 0,
          total: 0,
          over90: 0,
          months: new Set(),
        };
      }
      if (row.sourceType === 'Insurance AR') acc[key].insuranceTotal += row.total;
      if (row.sourceType === 'Patient AR') acc[key].patientTotal += row.total;
      acc[key].total += row.total;
      acc[key].over90 += row.over90;
      if (row.monthLabel) acc[key].months.add(row.monthLabel);
      return acc;
    }, {}))
      .map((row) => ({
        state: row.state,
        insuranceTotal: row.insuranceTotal,
        patientTotal: row.patientTotal,
        total: row.total,
        over90: row.over90,
        monthsTracked: row.months.size,
      }))
      .sort((a, b) => b.total - a.total || b.over90 - a.over90 || a.state.localeCompare(b.state));

    const byMonth = Object.values(allRows.reduce((acc, row) => {
      const key = row.monthLabel || 'Unspecified';
      if (!acc[key]) {
        acc[key] = {
          monthLabel: key,
          monthDate: row.monthDate,
          insuranceTotal: 0,
          patientTotal: 0,
          total: 0,
          over90: 0,
        };
      }
      if (row.sourceType === 'Insurance AR') acc[key].insuranceTotal += row.total;
      if (row.sourceType === 'Patient AR') acc[key].patientTotal += row.total;
      acc[key].total += row.total;
      acc[key].over90 += row.over90;
      return acc;
    }, {}))
      .sort((a, b) => {
        if (a.monthDate && b.monthDate) return b.monthDate - a.monthDate;
        if (a.monthDate) return -1;
        if (b.monthDate) return 1;
        return b.total - a.total || a.monthLabel.localeCompare(b.monthLabel);
      });

    const insuranceTotal = insuranceRows.reduce((sum, row) => sum + row.total, 0);
    const patientTotal = patientRows.reduce((sum, row) => sum + row.total, 0);
    const combinedTotal = insuranceTotal + patientTotal;
    const over90Total = allRows.reduce((sum, row) => sum + row.over90, 0);
    const topState = byState[0] || null;
    const hottestMonth = byMonth[0] || null;

    return {
      feedUrl: AGING_FEED_URL,
      sourceMeta,
      insuranceRows,
      patientRows,
      allRows,
      byState,
      byMonth,
      metrics: {
        insuranceTotal,
        patientTotal,
        combinedTotal,
        over90Total,
        stateCount: uniq(allRows.map((row) => row.state)).length,
        monthCount: uniq(allRows.map((row) => row.monthLabel)).length,
      },
      spotlight: {
        topState,
        hottestMonth,
      },
      privacy: {
        mode: 'safe-feed',
        note: 'Aging data is loaded only from the separate aggregate feeder sheet. The PHI workbook stays private and must not be published to the web.',
      },
    };
  }

  function buildInitialAgingModel() {
    return {
      loading: true,
      feedUrl: AGING_FEED_URL,
      sourceMeta: [],
      insuranceRows: [],
      patientRows: [],
      allRows: [],
      byState: [],
      byMonth: [],
      metrics: {
        insuranceTotal: 0,
        patientTotal: 0,
        combinedTotal: 0,
        over90Total: 0,
        stateCount: 0,
        monthCount: 0,
      },
      spotlight: {
        topState: null,
        hottestMonth: null,
      },
      privacy: {
        mode: 'safe-feed',
        note: 'Aging data is loading from the separate aggregate feeder sheet. The PHI workbook stays unpublished.',
      },
    };
  }

  function buildDisabledAgingModel() {
    return {
      disabled: true,
      loading: false,
      feedUrl: '',
      sourceMeta: [],
      insuranceRows: [],
      patientRows: [],
      allRows: [],
      byState: [],
      byMonth: [],
      metrics: {
        insuranceTotal: 0,
        patientTotal: 0,
        combinedTotal: 0,
        over90Total: 0,
        stateCount: 0,
        monthCount: 0,
      },
      spotlight: {
        topState: null,
        hottestMonth: null,
      },
      privacy: {
        mode: 'disabled',
        note: 'The Aging / AR view is intentionally disabled until an additional security layer is in place.',
      },
    };
  }

  function deriveIssues(dataset, sourceMeta) {
    const issues = [];

    dataset.interviews.forEach((item) => {
      const status = item.status.toLowerCase();
      const phase = item.phase.toLowerCase();
      const overdue = item.date && item.date < new Date();

      if (status.includes('no show') || status.includes('waiting') || status.includes('later')) {
        issues.push({
          name: item.name,
          source: item.source,
          state: item.state || 'Unknown',
          owner: 'Talent Ops',
          status: item.status || 'Needs review',
          priority: status.includes('no show') ? 'High' : 'Medium',
          risk: status.includes('no show') ? 'Pipeline loss' : 'Stalled interview',
          detail: item.notes || item.phase || 'Follow up with candidate and recruiter.',
          timeline: item.dateLabel || 'No date',
        });
      } else if (phase.includes('final') && overdue) {
        issues.push({
          name: item.name,
          source: item.source,
          state: item.state || 'Unknown',
          owner: 'Talent Ops',
          status: item.status || 'Final interview',
          priority: 'Medium',
          risk: 'Decision lag',
          detail: item.notes || 'Final stage candidate is sitting without a closed decision.',
          timeline: item.dateLabel || 'Past due',
        });
      }
    });

    dataset.finalHires.forEach((item) => {
      const comments = item.comments.toLowerCase();
      if (comments.includes('need dea') || comments.includes('pending') || comments.includes('no contract yet') || comments.includes('ask if')) {
        issues.push({
          name: item.name,
          source: item.source,
          state: splitStates(item.states).join(', ') || 'Multi-state',
          owner: 'Credentialing',
          status: comments.includes('no contract yet') ? 'No contract yet' : 'Pending follow-up',
          priority: comments.includes('no contract yet') ? 'High' : 'Medium',
          risk: 'Delayed activation',
          detail: item.comments,
          timeline: item.workingHours || 'Open',
        });
      }
    });

    dataset.newHiring.forEach((item) => {
      if (!item.name) return;
      const status = item.interviewStatus.toLowerCase();
      const credentialing = item.credentialing.toLowerCase();
      const profile = [item.specialty, item.rateLabel, item.hours].filter(Boolean).join(' · ');

      // Closed or not-yet-engaged rows are not operational issues.
      if (!status || /not proceeding|no response|on hold|onboarded|new applicant/.test(status)) return;

      if (/pending contract|contract sent/.test(status)) {
        issues.push({
          name: item.name,
          source: item.source,
          state: item.state || 'Unknown',
          owner: 'Recruiting',
          status: item.interviewStatus,
          priority: 'High',
          risk: 'Contract pending',
          detail: profile || 'Awaiting signed contract',
          timeline: item.interviewDate ? `Interviewed ${item.interviewDate}` : 'Open',
        });
        return;
      }

      if (/contract signed/.test(status)) {
        if (/complete/.test(credentialing)) return;
        issues.push({
          name: item.name,
          source: item.source,
          state: item.state || 'Unknown',
          owner: 'Credentialing',
          status: item.credentialing || 'Awaiting credentialing sheet',
          priority: /received|in progress/.test(credentialing) ? 'Medium' : 'High',
          risk: 'Delayed activation',
          detail: [profile, item.dea].filter(Boolean).join(' · ') || 'Signed contract, credentialing not started',
          timeline: item.contractSignedDate ? `Signed ${item.contractSignedDate}` : 'Open',
        });
        return;
      }

      if (/interview/.test(status)) {
        issues.push({
          name: item.name,
          source: item.source,
          state: item.state || 'Unknown',
          owner: 'Recruiting',
          status: item.interviewStatus,
          priority: 'Medium',
          risk: 'Interview follow-up',
          detail: profile || 'Interview in progress',
          timeline: item.interviewDate || 'Open',
        });
      }
    });

    dataset.candidatePool.forEach((item) => {
      const comments = item.comments.toLowerCase();
      if (!item.name) return;
      if (comments.includes('denied') || comments.includes('will need supervision') || comments.includes('applied for license')) {
        issues.push({
          name: item.name,
          source: item.source,
          state: item.stateLicense || 'Unknown',
          owner: 'Recruiting',
          status: 'Candidate review',
          priority: comments.includes('denied') ? 'High' : 'Medium',
          risk: comments.includes('denied') ? 'Blocker' : 'Activation dependency',
          detail: item.comments,
          timeline: 'Current',
        });
      }
    });

    sourceMeta.forEach((item) => {
      if (!item.ok) {
        issues.push({
          name: item.label,
          source: 'System',
          state: 'N/A',
          owner: 'Data Ops',
          status: 'Unavailable',
          priority: 'High',
          risk: 'Source outage',
          detail: item.error || 'Tab is unavailable and no cache exists.',
          timeline: 'Immediate',
        });
      }
    });

    return issues;
  }

  function buildHubstaffModel(rawRows, sourceState = 'live', sourceError = '') {
    const rows = (rawRows || [])
      .filter((row) => row.employee_name || row.team_name || row.tracked_hours)
      .map(normalizeHubstaffRawRow);

    const employeeCount = uniq(rows.map((row) => row.employeeName)).length;
    const trackedHours = rows.reduce((sum, row) => sum + row.trackedHours, 0);
    const payrollEstimate = rows.reduce((sum, row) => sum + row.payrollEstimate, 0);
    const activityRows = rows.filter((row) => Number.isFinite(row.activityPercent));
    const activityRate = activityRows.length
      ? activityRows.reduce((sum, row) => sum + row.activityPercent, 0) / activityRows.length
      : 0;
    const latestUpdate = rows
      .map((row) => row.sourceUpdatedAt)
      .filter(Boolean)
      .sort((a, b) => a - b)
      .pop() || null;
    const staleThresholdMs = 24 * 60 * 60 * 1000;
    const stale = !latestUpdate || (Date.now() - latestUpdate.getTime()) > staleThresholdMs;
    const attendanceIssues = rows.filter((row) => row.attendanceStatus && row.attendanceStatus !== 'No flag').length;
    const topEmployees = Object.values(rows.reduce((acc, row) => {
      const key = row.employeeName || 'Unknown';
      if (!acc[key]) {
        acc[key] = {
          employeeName: key,
          trackedHours: 0,
          payrollEstimate: 0,
          activityTotal: 0,
          activityCount: 0,
        };
      }
      acc[key].trackedHours += row.trackedHours;
      acc[key].payrollEstimate += row.payrollEstimate;
      acc[key].activityTotal += row.activityPercent;
      acc[key].activityCount += 1;
      return acc;
    }, {}))
      .map((row) => ({
        employeeName: row.employeeName,
        trackedHours: row.trackedHours,
        payrollEstimate: row.payrollEstimate,
        activityPercent: row.activityCount ? row.activityTotal / row.activityCount : 0,
      }))
      .sort((a, b) => b.trackedHours - a.trackedHours)
      .slice(0, 5);

    return {
      configured: hubstaffJsonConfigured(),
      source: sourceState,
      sourceUrl: HUBSTAFF_CSV_URL,
      sourceError,
      loadedAt: latestUpdate,
      stale,
      staleReason: stale
        ? (latestUpdate
          ? 'Hubstaff snapshot is older than 24 hours.'
          : 'Hubstaff rows are missing a usable source_updated_at timestamp.')
        : '',
      employeeCount,
      trackedHours,
      activityRate,
      payrollEstimate,
      attendanceIssues,
      rows,
      topEmployees,
    };
  }

  function buildInitialHubstaffModel() {
    if (!hubstaffJsonConfigured()) {
      return {
        configured: false,
        source: 'not_configured',
        sourceUrl: HUBSTAFF_CSV_URL,
        sourceError: '',
        loadedAt: null,
        stale: false,
        staleReason: '',
        employeeCount: 0,
        trackedHours: 0,
        activityRate: 0,
        payrollEstimate: 0,
        attendanceIssues: 0,
        rows: [],
        topEmployees: [],
      };
    }

    return {
      configured: true,
      source: 'loading',
      sourceUrl: HUBSTAFF_CSV_URL,
      sourceError: '',
      loadedAt: null,
      stale: false,
      staleReason: '',
      employeeCount: 0,
      trackedHours: 0,
      activityRate: 0,
      payrollEstimate: 0,
      attendanceIssues: 0,
      rows: [],
      topEmployees: [],
    };
  }

  function buildModel(rawTabs, sourceMeta, hubstaffModel, agingModel) {
    const dataset = {
      candidatePool: rawTabs.candidatePool.map(normalizeCandidatePoolRow),
      interviews: rawTabs.interviews.map(normalizeInterviewRow),
      finalHires: rawTabs.finalHires.map(normalizeFinalHireRow),
      currentWorkforce: rawTabs.currentWorkforce.map(normalizeWorkforceRow),
      resumePool: rawTabs.resumePool.map(normalizeResumePoolRow),
      newHiring: rawTabs.newHiring.map(normalizeNewHiringRow),
    };

    const candidateNames = uniq([
      ...dataset.candidatePool.map((item) => item.name),
      ...dataset.interviews.map((item) => item.name),
      ...dataset.finalHires.map((item) => item.name),
      ...dataset.newHiring.map((item) => item.name),
    ]);

    const workforceStates = uniq(dataset.currentWorkforce.map((item) => item.licensedState));
    const openInterviewCount = dataset.interviews.filter((item) => !/done|selected/i.test(item.status)).length;
    // Final Sheet is retired; signed/onboarded rows in the hiring feed stand in for it.
    const finalSignedCount = dataset.finalHires.length
      || dataset.newHiring.filter((item) => /contract signed|onboard/i.test(item.interviewStatus)).length;
    const activeWorkforceCount = uniq(dataset.currentWorkforce.map((item) => item.providerName)).length;
    const referralSourceCount = dataset.newHiring.filter((item) => item.referralSource).length;
    const issues = deriveIssues(dataset, sourceMeta);

    return {
      loadedAt: new Date(),
      workbookUrl: WORKBOOK_PUBLISHED_URL,
      sourceMeta,
      hubstaff: hubstaffModel,
      aging: agingModel,
      dataset,
      issues,
      metrics: {
        totalCandidates: candidateNames.length,
        openInterviews: openInterviewCount,
        finalSigned: finalSignedCount,
        activeWorkforce: activeWorkforceCount,
        statesCovered: workforceStates.length,
        referralSourcesTracked: referralSourceCount,
        issueCount: issues.length,
      },
      filterValues: {
        states: uniq([
          ...dataset.interviews.map((item) => item.state),
          ...dataset.newHiring.flatMap((item) => splitStates(item.state)),
          ...dataset.currentWorkforce.flatMap((item) => splitStates(item.licensedState)),
        ]),
        specialties: uniq([
          ...dataset.currentWorkforce.map((item) => item.specialty),
          ...dataset.newHiring.map((item) => item.specialty),
          ...dataset.finalHires.map((item) => item.title),
          ...dataset.candidatePool.map((item) => item.title),
        ]),
        statuses: uniq([
          ...dataset.interviews.map((item) => item.status),
          ...issues.map((item) => item.status),
          ...dataset.newHiring.map((item) => item.interviewStatus),
        ]),
        sources: ['All sources', 'Candidate Pool', 'Interview Tracker', 'Final Hires', 'Current Workforce', 'Resume Pool', 'New Hiring', 'System'],
      },
    };
  }

  async function loadWorkbookData() {
    const primaryResults = await Promise.all(TAB_CONFIG.map(loadTab));
    const rawTabs = {};
    const sourceMeta = [];

    primaryResults.forEach(({ rows, meta }) => {
      rawTabs[meta.id] = rows;
      sourceMeta.push(meta);
    });

    let hubstaffModel;
    if (!hubstaffJsonConfigured()) {
      hubstaffModel = {
        configured: false,
        source: 'not_configured',
        sourceUrl: HUBSTAFF_CSV_URL,
        sourceError: '',
        loadedAt: null,
        stale: false,
        staleReason: '',
        employeeCount: 0,
        trackedHours: 0,
        activityRate: 0,
        payrollEstimate: 0,
        attendanceIssues: 0,
        rows: [],
        topEmployees: [],
      };
    } else {
      try {
        const rows = await fetchCsv(HUBSTAFF_CSV_URL);
        hubstaffModel = buildHubstaffModel(rows, 'live', '');
      } catch (error) {
        hubstaffModel = {
          configured: true,
          source: 'unavailable',
          sourceUrl: HUBSTAFF_CSV_URL,
          sourceError: cleanText(error.message || 'Unable to load Hubstaff CSV'),
          loadedAt: null,
          stale: false,
          staleReason: '',
          employeeCount: 0,
          trackedHours: 0,
          activityRate: 0,
          payrollEstimate: 0,
          attendanceIssues: 0,
          rows: [],
          topEmployees: [],
        };
      }
    }

    return buildModel(
      rawTabs,
      sourceMeta,
      hubstaffModel,
      AGING_ENABLED ? buildInitialAgingModel() : buildDisabledAgingModel()
    );
  }

  async function loadPrimaryWorkbookData() {
    const primaryResults = await Promise.all(TAB_CONFIG.map(loadTab));
    const rawTabs = {};
    const sourceMeta = [];

    primaryResults.forEach(({ rows, meta }) => {
      rawTabs[meta.id] = rows;
      sourceMeta.push(meta);
    });

    return buildModel(
      rawTabs,
      sourceMeta,
      buildInitialHubstaffModel(),
      AGING_ENABLED ? buildInitialAgingModel() : buildDisabledAgingModel()
    );
  }

  async function loadAgingData() {
    if (!AGING_ENABLED) {
      return buildDisabledAgingModel();
    }
    const agingResults = await Promise.all(AGING_TAB_CONFIG.map(loadAgingTab));
    const rawAgingTabs = {};
    const agingSourceMeta = [];

    agingResults.forEach(({ rows, meta }) => {
      rawAgingTabs[meta.id] = rows;
      agingSourceMeta.push(meta);
    });

    return buildAgingModel(rawAgingTabs, agingSourceMeta);
  }

  async function loadHubstaffData() {
    if (!hubstaffJsonConfigured()) {
      return buildInitialHubstaffModel();
    }

    try {
      const rows = await fetchCsv(HUBSTAFF_CSV_URL);
      return buildHubstaffModel(rows, 'live', '');
    } catch (error) {
      return {
        configured: true,
        source: 'unavailable',
        sourceUrl: HUBSTAFF_CSV_URL,
        sourceError: cleanText(error.message || 'Unable to load Hubstaff CSV'),
        loadedAt: null,
        stale: false,
        staleReason: '',
        employeeCount: 0,
        trackedHours: 0,
        activityRate: 0,
        payrollEstimate: 0,
        attendanceIssues: 0,
        rows: [],
        topEmployees: [],
      };
    }
  }

  return {
    TAB_CONFIG,
    HUBSTAFF_CSV_URL,
    AGING_FEED_URL,
    AGING_ENABLED,
    WORKBOOK_PUBLISHED_URL,
    loadWorkbookData,
    loadPrimaryWorkbookData,
    loadAgingData,
    loadHubstaffData,
    utils: {
      cleanText,
      parseDate,
      parseRate,
      parseCSV,
      splitStates,
      uniq,
      normalizeNewHiringRow,
      normalizeHiringStatus,
    },
  };
})();
