(() => {
  const headers = {
    Animals: ['id', 'pen', 'stage', 'count', 'avgWeightKg', 'notes'],
    Feed: ['id', 'item', 'qtyKg', 'reorderKg', 'pricePerKg', 'supplier', 'phone'],
    Expenses: ['id', 'date', 'category', 'description', 'amount', 'paidTo'],
    Investors: ['id', 'name', 'amount', 'date', 'notes'],
    Orders: ['id', 'date', 'item', 'qtyKg', 'estCost', 'supplier', 'status'],
    Suggestions: ['id', 'date', 'userEmail', 'suggestion', 'status'],
    Activity: ['id', 'date', 'userEmail', 'action', 'sheet', 'recordId', 'summary', 'details']
  };
  const requiredFields = {
    Animals: ['pen', 'stage', 'count', 'avgWeightKg'],
    Feed: ['item', 'qtyKg', 'reorderKg', 'pricePerKg', 'supplier'],
    Expenses: ['date', 'category', 'description', 'amount', 'paidTo'],
    Investors: ['name', 'amount', 'date'],
    Orders: ['date', 'item', 'qtyKg', 'estCost', 'supplier', 'status'],
    Suggestions: ['suggestion']
  };
  const numericFields = new Set(['count', 'avgWeightKg', 'qtyKg', 'reorderKg', 'pricePerKg', 'amount', 'estCost']);
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/';
  const sessionKey = 'oink-farms-admin-session';
  let token = '';
  let tokenExpiresAt = 0;
  let tokenClient;
  let userEmail = '';

  function config() {
    const value = window.OINK_CONFIG || {};
    if (!value.googleClientId || value.googleClientId.startsWith('ADD_')
      || !value.spreadsheetId || value.spreadsheetId.startsWith('ADD_')) {
      throw new Error('Google Sheets setup is incomplete. Add the OAuth client ID and spreadsheet ID in admin/config.js.');
    }
    return value;
  }

  function clearSession() {
    token = '';
    tokenExpiresAt = 0;
    userEmail = '';
    window.sessionStorage.removeItem(sessionKey);
  }

  function saveSession() {
    window.sessionStorage.setItem(sessionKey, JSON.stringify({
      token,
      expiresAt: tokenExpiresAt,
      userEmail
    }));
  }

  function googleRequest() {
    return new Promise((resolve, reject) => {
      tokenClient.callback = response => {
        if (response.error) {
          reject(new Error(response.error_description || 'Google sign-in was not completed.'));
          return;
        }
        const lifetime = Number(response.expires_in);
        if (!response.access_token || !Number.isFinite(lifetime) || lifetime <= 0) {
          reject(new Error('Google did not return a valid access token. Please sign in again.'));
          return;
        }
        token = response.access_token;
        tokenExpiresAt = Date.now() + lifetime * 1000;
        resolve();
      };
      tokenClient.requestAccessToken({ prompt: 'select_account consent' });
    });
  }

  async function request(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers
      }
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error(`Google Sheets returned an invalid response (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const message = result.error?.message || `Google Sheets request failed (HTTP ${response.status}).`;
      if (response.status === 401) {
        clearSession();
        throw new Error('Google access expired. Sign in again to continue.');
      }
      if (response.status === 403) throw new Error('This Google account needs access to the farm spreadsheet. Ask the owner to share it with this account as an Editor.');
      throw new Error(message);
    }
    return result;
  }

  const sheetUrl = (sheetId, suffix = '') =>
    `${base}${encodeURIComponent(sheetId)}${suffix}`;
  const rangeUrl = (sheet, range, query = '') =>
    `${sheetUrl(config().spreadsheetId, `/values/${encodeURIComponent(`${sheet}!${range}`)}${query}`)}`;

  async function sheetMetadata() {
    return request(sheetUrl(config().spreadsheetId, '?fields=sheets(properties(sheetId,title))'));
  }

  async function ensureTabs() {
    let metadata = await sheetMetadata();
    let existing = new Map((metadata.sheets || []).map(s => [s.properties.title, s.properties.sheetId]));
    const missing = Object.keys(headers).filter(name => !existing.has(name));
    if (missing.length) {
      await request(sheetUrl(config().spreadsheetId, ':batchUpdate'), {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map(title => ({ addSheet: { properties: { title } } })) })
      });
      metadata = await sheetMetadata();
      existing = new Map((metadata.sheets || []).map(s => [s.properties.title, s.properties.sheetId]));
    }

    for (const [name, columns] of Object.entries(headers)) {
      const data = await request(rangeUrl(name, 'A:Z'));
      const firstRow = data.values?.[0] || [];
      if (!firstRow.length) {
        await request(rangeUrl(name, 'A1', '?valueInputOption=RAW'), {
          method: 'PUT',
          body: JSON.stringify({ values: [columns] })
        });
      } else if (columns.some((column, index) => firstRow[index] !== column)) {
        throw new Error(`The "${name}" tab needs these headers in row 1, in order: ${columns.join(', ')}.`);
      }
    }
    return existing;
  }

  async function readSheet(name) {
    const result = await request(rangeUrl(name, 'A:Z', '?valueRenderOption=UNFORMATTED_VALUE'));
    const rows = result.values || [];
    const columns = headers[name];
    return rows.slice(1).map((cells, index) => {
      const row = { _rowNumber: index + 2 };
      columns.forEach((column, columnIndex) => {
        let value = cells[columnIndex] ?? '';
        if (column === 'id' || ['count', 'avgWeightKg', 'qtyKg', 'reorderKg', 'pricePerKg', 'amount', 'estCost'].includes(column)) {
          value = value === '' ? '' : Number(value);
        }
        if ((column === 'date') && typeof value === 'number') {
          value = new Date(Date.UTC(1899, 11, 30) + value * 86400000).toISOString().slice(0, 10);
        }
        row[column] = value;
      });
      return row.id === '' || !Number.isFinite(row.id) ? null : row;
    }).filter(Boolean);
  }

  async function loadAll() {
    await ensureTabs();
    const entries = await Promise.all(Object.keys(headers).map(async name => [name, await readSheet(name)]));
    return Object.fromEntries(entries);
  }

  function rowValues(sheet, row) {
    return headers[sheet].map(column => row[column] ?? '');
  }

  function nextId(rows) {
    return Math.max(Date.now(), ...rows.map(row => Number(row.id) || 0)) + Math.floor(Math.random() * 1000);
  }

  async function appendRow(sheet, row) {
    await request(rangeUrl(sheet, 'A:Z', ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS'), {
      method: 'POST',
      body: JSON.stringify({ majorDimension: 'ROWS', values: [rowValues(sheet, row)] })
    });
  }

  function validateEntry(sheet, row) {
    const unknown = Object.keys(row).filter(column => !['_rowNumber', 'id'].includes(column) && !headers[sheet].includes(column));
    if (unknown.length) throw new Error(`Unknown ${sheet} field: ${unknown.join(', ')}.`);
    for (const field of requiredFields[sheet]) {
      const value = row[field];
      if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
        throw new Error(`${field} is required.`);
      }
      if (numericFields.has(field) && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
        throw new Error(`${field} must be a non-negative number.`);
      }
    }
    if (row.date && !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(String(row.date))) {
      throw new Error('Enter a valid date.');
    }
    if (sheet === 'Expenses' && !['Feed', 'Medicine', 'Labour', 'Electricity', 'Water', 'Transport', 'Repairs', 'Other'].includes(row.category)) {
      throw new Error('Choose a valid expense category.');
    }
    if (sheet === 'Orders' && !['Pending', 'Delivered'].includes(row.status)) {
      throw new Error('Choose a valid order status.');
    }
    if (sheet === 'Suggestions' && String(row.suggestion).trim().length > 2000) {
      throw new Error('Suggestions must be 2,000 characters or fewer.');
    }
  }

  async function logChange(action, sheet, recordId, before, after) {
    const rows = await readSheet('Activity');
    const summary = action === 'CREATE'
      ? `Created ${sheet} record`
      : action === 'UPDATE'
        ? `Updated ${sheet} record`
        : action === 'DELETE'
          ? `Deleted ${sheet} record`
          : `Submitted a suggestion`;
    const entry = {
      id: nextId(rows),
      date: new Date().toISOString(),
      userEmail,
      action,
      sheet,
      recordId,
      summary,
      details: JSON.stringify({ before: before || null, after: after || null })
    };
    try {
      await appendRow('Activity', entry);
    } catch (error) {
      throw new Error(`The change was saved to the spreadsheet, but its activity log failed. Do not retry the change. ${error.message}`);
    }
  }

  async function api(method, path, body) {
    const parts = path.split('/');
    if (method === 'GET' && path === 'data') return loadAll();
    const sheet = parts[0];
    if (!headers[sheet] || sheet === 'Activity') throw new Error('Unknown or read-only farm data tab.');
    const rows = await readSheet(sheet);

    if (method === 'POST') {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Enter valid data before saving.');
      const id = nextId(rows);
      const created = { ...body, id };
      if (sheet === 'Suggestions') {
        created.date = new Date().toISOString();
        created.userEmail = userEmail;
        created.status = 'New';
      }
      validateEntry(sheet, created);
      await appendRow(sheet, created);
      await logChange(sheet === 'Suggestions' ? 'SUGGESTION' : 'CREATE', sheet, id, null, created);
      return created;
    }

    const id = Number(parts[1]);
    const current = rows.find(row => Number(row.id) === id);
    if (!current) throw new Error('The requested entry was not found. Refresh and try again.');
    if (method === 'PUT') {
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Enter valid data before saving.');
      const updated = { ...current, ...body, id };
      validateEntry(sheet, updated);
      const lastColumn = String.fromCharCode(64 + headers[sheet].length);
      await request(rangeUrl(sheet, `A${current._rowNumber}:${lastColumn}${current._rowNumber}`, '?valueInputOption=RAW'), {
        method: 'PUT',
        body: JSON.stringify({ majorDimension: 'ROWS', values: [rowValues(sheet, updated)] })
      });
      await logChange('UPDATE', sheet, id, current, updated);
      return updated;
    }
    if (method === 'DELETE') {
      const metadata = await sheetMetadata();
      const tab = metadata.sheets.find(item => item.properties.title === sheet);
      if (!tab) throw new Error(`The "${sheet}" tab is missing from the spreadsheet.`);
      await request(sheetUrl(config().spreadsheetId, ':batchUpdate'), {
        method: 'POST',
        body: JSON.stringify({
          requests: [{
            deleteDimension: {
              range: {
                sheetId: tab.properties.sheetId,
                dimension: 'ROWS',
                startIndex: current._rowNumber - 1,
                endIndex: current._rowNumber
              }
            }
          }]
        })
      });
      await logChange('DELETE', sheet, id, current, null);
      return { ok: true };
    }
    throw new Error('Unsupported spreadsheet operation.');
  }

  window.OinkSheets = {
    get userEmail() { return userEmail; },
    async signIn() {
      const settings = config();
      if (!window.google?.accounts?.oauth2) {
        throw new Error('Google Sign-In is still loading. Wait a moment and try again.');
      }
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: settings.googleClientId,
        scope: 'openid email https://www.googleapis.com/auth/spreadsheets',
        callback: () => {}
      });
      await googleRequest();
      const profile = await request('https://www.googleapis.com/oauth2/v3/userinfo');
      userEmail = profile.email || '';
      saveSession();
      await ensureTabs();
      return token;
    },
    restoreSession() {
      const saved = window.sessionStorage.getItem(sessionKey);
      if (!saved) return false;
      try {
        const session = JSON.parse(saved);
        if (typeof session.token !== 'string' || !session.token
          || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now() + 30000
          || typeof session.userEmail !== 'string' || !session.userEmail) {
          clearSession();
          return false;
        }
        token = session.token;
        tokenExpiresAt = session.expiresAt;
        userEmail = session.userEmail;
        return true;
      } catch {
        clearSession();
        return false;
      }
    },
    signOut() {
      clearSession();
    },
    api
  };
})();
