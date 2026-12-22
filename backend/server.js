require('dotenv').config();
console.log('injected env');

const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

app.use(cors());
app.use(express.json());

const rootDir = path.join(__dirname, '..');
app.use(express.static(rootDir));

app.get('/', (req, res) => {
  res.sendFile(path.join(rootDir, 'index.html'));
});

const dbDir = path.join(__dirname, 'database');
fs.mkdirSync(dbDir, { recursive: true });
const dbPath = path.join(dbDir, 'vipay.db');

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('SQLite connection error:', err.message);
  } else {
    console.log('connected to SQLite database');
  }
});

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      txnId TEXT UNIQUE NOT NULL,
      senderUpi TEXT NOT NULL,
      receiverUpi TEXT NOT NULL,
      phone TEXT NOT NULL,
      amount REAL NOT NULL,
      note TEXT,
      status TEXT NOT NULL,
      createdAt INTEGER NOT NULL
    )
  `);
});

function settleExpiredTransactions(callback) {
  const cutoff = Date.now() - 15000;
  db.run(
    `UPDATE transactions SET status = 'SUCCESS' WHERE status = 'PENDING_UNDO' AND createdAt <= ?`,
    [cutoff],
    function (err) {
      if (callback) callback(err, this ? this.changes : 0);
    }
  );
}

app.get('/api/transactions', (req, res) => {
  settleExpiredTransactions(() => {
    db.all('SELECT * FROM transactions ORDER BY id DESC', [], (err, rows) => {
      if (err) {
        return res.status(500).json({ success: false, message: 'பட்டியலை எடுக்க முடியவில்லை.' });
      }
      return res.json({ success: true, transactions: rows });
    });
  });
});

app.post('/api/transactions/send', (req, res) => {
  const { senderUpi, receiverUpi, phone, amount, note } = req.body || {};
  const cleanPhone = String(phone || '').trim();
  const numericAmount = Number(amount);

  if (!cleanPhone || !numericAmount || numericAmount <= 0) {
    return res.status(400).json({
      success: false,
      message: 'சரியான மொபைல் எண் மற்றும் தொகையை உள்ளிடவும்.'
    });
  }

  const txnId = 'TXN' + Date.now();
  const createdAt = Date.now();
  const sender = senderUpi || 'thiru@upi';
  const receiver = receiverUpi || `${cleanPhone}@upi`;

  const sql = `
    INSERT INTO transactions (txnId, senderUpi, receiverUpi, phone, amount, note, status, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDING_UNDO', ?)
  `;

  db.run(sql, [txnId, sender, receiver, cleanPhone, numericAmount, note || 'UPI payment', createdAt], function (err) {
    if (err) {
      return res.status(500).json({ success: false, message: 'பரிவர்த்தனையை சேமிக்க முடியவில்லை.' });
    }

    setTimeout(() => {
      db.run(
        `UPDATE transactions SET status = 'SUCCESS' WHERE txnId = ? AND status = 'PENDING_UNDO'`,
        [txnId]
      );
    }, 15000);

    return res.status(201).json({
      success: true,
      message: `₹${numericAmount} அனுப்பப்பட்டது. 15 வினாடிகளில் Undo செய்யலாம்.`,
      transaction: {
        txnId,
        senderUpi: sender,
        receiverUpi: receiver,
        phone: cleanPhone,
        amount: numericAmount,
        status: 'PENDING_UNDO',
        createdAt
      }
    });
  });
});

app.post('/api/transactions/confirm', (req, res) => {
  const cleanTxnId = String(req.body?.txnId || '').trim();
  if (!cleanTxnId) {
    return res.status(400).json({ success: false, message: 'Transaction ID தேவை.' });
  }

  db.get('SELECT * FROM transactions WHERE txnId = ?', [cleanTxnId], (err, row) => {
    if (err) {
      return res.status(500).json({ success: false, message: 'நிலையை சரிபார்க்க முடியவில்லை.' });
    }
    if (!row) {
      return res.status(404).json({ success: false, message: 'பரிவர்த்தனை கிடைக்கவில்லை.' });
    }

    if (row.status === 'UNDONE') {
      return res.json({ success: true, status: 'UNDONE', message: 'பரிவர்த்தனை ஏற்கனவே Undo செய்யப்பட்டது.' });
    }

    if (row.status === 'SUCCESS') {
      return res.json({ success: true, status: 'SUCCESS', message: 'பரிவர்த்தனை ஏற்கனவே வெற்றிகரமாக முடிந்தது.' });
    }

    db.run(
      `UPDATE transactions SET status = 'SUCCESS' WHERE txnId = ? AND status = 'PENDING_UNDO'`,
      [cleanTxnId],
      function (updateErr) {
        if (updateErr) {
          return res.status(500).json({ success: false, message: 'நிலையை மாற்ற முடியவில்லை.' });
        }
        return res.json({
          success: true,
          status: 'SUCCESS',
          message: 'பரிவர்த்தனை வெற்றிகரமாக முடிந்தது (SUCCESS).'
        });
      }
    );
  });
});

function handleUndo(txnId, res) {
  const cleanTxnId = String(txnId || '').trim();
  if (!cleanTxnId) {
    return res.status(400).json({ success: false, message: 'Transaction ID தேவை.' });
  }

  db.get('SELECT * FROM transactions WHERE txnId = ?', [cleanTxnId], (err, row) => {
    if (err) {
      return res.status(500).json({ success: false, message: 'Undo சரிபார்க்க முடியவில்லை.' });
    }
    if (!row) {
      return res.status(404).json({ success: false, message: 'பரிவர்த்தனை கிடைக்கவில்லை.' });
    }

    if (row.status === 'UNDONE') {
      return res.json({
        success: true,
        alreadyUndone: true,
        message: `பரிவர்த்தனை (${cleanTxnId}) ஏற்கனவே Undo செய்யப்பட்டது.`
      });
    }

    const elapsedSeconds = (Date.now() - Number(row.createdAt)) / 1000;
    if (row.status !== 'PENDING_UNDO' || elapsedSeconds > 15) {
      return res.status(400).json({ success: false, message: 'Undo கால அவகாசம் முடிந்துவிட்டது.' });
    }

    db.run(
      `UPDATE transactions SET status = 'UNDONE' WHERE txnId = ? AND status = 'PENDING_UNDO'`,
      [cleanTxnId],
      function (updateErr) {
        if (updateErr) {
          return res.status(500).json({ success: false, message: 'Undo செய்ய முடியவில்லை.' });
        }
        if (this.changes === 0) {
          return res.status(409).json({ success: false, message: 'பரிவர்த்தனை நிலை ஏற்கனவே மாறிவிட்டது.' });
        }
        return res.json({
          success: true,
          message: `பரிவர்த்தனை (${cleanTxnId}) நிறுத்தப்பட்டது. ₹${row.amount} திரும்பப் பெறப்பட்டது.`
        });
      }
    );
  });
}

app.post('/api/transactions/undo', (req, res) => {
  return handleUndo(req.body?.txnId, res);
});

app.post('/api/transactions/undo/:txnId', (req, res) => {
  return handleUndo(req.params.txnId, res);
});

app.listen(PORT, HOST, () => {
  console.log(`server running http://localhost:${PORT} and http://10.176.43.190:${PORT}`);
});