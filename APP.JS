const API_BASE = "http://localhost:3000";

function showNetworkError(message, statusBox) {
  if (statusBox) {
    statusBox.textContent = message;
  }
  if (typeof showServerErrorBanner === "function") {
    showServerErrorBanner(message);
  }
}

function clearNetworkError() {
  if (typeof hideServerErrorBanner === "function") {
    hideServerErrorBanner();
  }
}

class UpiUndoController {
  constructor(undoDurationSeconds = 15) {
    this.undoDurationSeconds = undoDurationSeconds;
    this.activeTransaction = null;
    this.timerInterval = null;
  }

  startTransaction(transactionId, phoneNumber, amount) {
    if (!transactionId || !phoneNumber || !amount || amount <= 0) {
      return {
        ok: false,
        status: "INVALID_INPUT",
        message: "சரியான Transaction ID, Phone Number மற்றும் தொகையை உள்ளிடவும்."
      };
    }

    this.clearTimer();

    this.activeTransaction = {
      transactionId: String(transactionId).trim(),
      phoneNumber: String(phoneNumber).trim(),
      amount: Number(amount),
      remainingSeconds: this.undoDurationSeconds,
      status: "UNDO_AVAILABLE"
    };

    this.onTick(this.activeTransaction);

    this.timerInterval = setInterval(async () => {
      if (!this.activeTransaction) return;

      this.activeTransaction.remainingSeconds -= 1;

      if (this.activeTransaction.remainingSeconds > 0) {
        this.activeTransaction.status = "UNDO_AVAILABLE";
        this.onTick(this.activeTransaction);
      } else {
        const expiredTxn = this.activeTransaction;
        expiredTxn.status = "UNDO_EXPIRED";
        this.activeTransaction = null;
        this.clearTimer();
        await this.onExpire(expiredTxn);
      }
    }, 1000);

    return {
      ok: true,
      transaction: { ...this.activeTransaction }
    };
  }

  onTick(txn) {
    showTopUndoBanner(txn);
  }

  async onExpire(txn) {
    hideTopUndoBanner();
    await this.confirmTransaction(txn.transactionId);
  }

  async confirmTransaction(transactionId) {
    try {
      const res = await fetch(`${API_BASE}/api/transactions/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txnId: transactionId })
      });
      const data = await res.json();

      if (res.ok && data?.success !== false) {
        clearNetworkError();
        const statusBox = document.getElementById("statusBox");
        if (statusBox) {
          statusBox.textContent = data?.message || "பரிவர்த்தனை வெற்றிகரமாக முடிந்தது (SUCCESS).";
        }
      }
    } catch (err) {
      // சர்வர் இணைப்பு தற்காலிகமாக இல்லாவிட்டாலும் history-ஐப் புதுப்பிக்க முயற்சிக்கும்
    } finally {
      await loadTransactions();
    }
  }

  async undoTransaction(transactionId, phoneNumber) {
    if (!this.activeTransaction) {
      return {
        ok: false,
        status: "NO_ACTIVE_TXN",
        message: "Undo செய்யக்கூடிய பரிவர்த்தனை இல்லை."
      };
    }

    const txn = this.activeTransaction;

    if (
      txn.transactionId !== String(transactionId).trim() ||
      (phoneNumber && txn.phoneNumber !== String(phoneNumber).trim())
    ) {
      return {
        ok: false,
        status: "MISMATCH",
        message: "Transaction ID அல்லது Phone Number பொருந்தவில்லை."
      };
    }

    if (txn.status !== "UNDO_AVAILABLE" || txn.remainingSeconds <= 0) {
      this.clearTimer();
      hideTopUndoBanner();
      return {
        ok: false,
        status: "UNDO_EXPIRED",
        message: "Undo கால அவகாசம் முடிந்துவிட்டது."
      };
    }

    this.clearTimer();
    hideTopUndoBanner();
    this.activeTransaction = null;

    try {
      const res = await fetch(`${API_BASE}/api/transactions/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txnId: txn.transactionId })
      });
      const data = await res.json();

      if (!res.ok || data?.success === false) {
        return {
          ok: false,
          status: "UNDO_FAILED",
          message: data?.message || "Undo செய்ய முடியவில்லை."
        };
      }

      clearNetworkError();
      txn.status = "FROZEN_AND_REVERSED";
      await loadTransactions();

      return {
        ok: true,
        status: txn.status,
        message:
          data?.message ||
          `பரிவர்த்தனை (${txn.transactionId}) நிறுத்தப்பட்டது. ₹${txn.amount} திரும்பப் பெறப்பட்டது.`
      };
    } catch (err) {
      const msg = "Undo செய்யும்போது சர்வர் பிழை ஏற்பட்டது.";
      showNetworkError(msg);
      return {
        ok: false,
        status: "NETWORK_ERROR",
        message: msg
      };
    }
  }

  clearTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }
}

const controller = new UpiUndoController(15);

function showTopUndoBanner(txn) {
  let banner = document.getElementById("topUndoBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "topUndoBanner";
    banner.style.cssText =
      "position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:9999;background:#1e293b;color:#fff;padding:12px 18px;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,0.25);display:flex;align-items:center;gap:12px;font-family:sans-serif;";
    document.body.appendChild(banner);
  }

  banner.innerHTML = `
    <span>₹${txn.amount} அனுப்பப்பட்டது (${txn.phoneNumber}) — <strong>${txn.remainingSeconds}s</strong></span>
    <button id="topUndoBtn" style="background:#ef4444;color:#fff;border:none;padding:6px 12px;border-radius:6px;cursor:pointer;font-weight:bold;">Undo</button>
  `;

  const undoBtn = document.getElementById("topUndoBtn");
  undoBtn.onclick = async () => {
    const statusBox = document.getElementById("statusBox");
    const res = await controller.undoTransaction(txn.transactionId, txn.phoneNumber);
    if (statusBox) statusBox.textContent = res.message;
  };
}

function hideTopUndoBanner() {
  const banner = document.getElementById("topUndoBanner");
  if (banner) {
    banner.remove();
  }
}

async function sendPayment() {
  const txnIdInput = document.getElementById("txnId");
  const txnId = txnIdInput ? txnIdInput.value.trim() : "";
  const phone = document.getElementById("phone").value.trim();
  const amount = Number(document.getElementById("amount").value);
  const statusBox = document.getElementById("statusBox");

  if (!phone || amount <= 0) {
    if (statusBox) statusBox.textContent = "சரியான எண் மற்றும் தொகையை உள்ளிடவும்";
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/transactions/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        senderUpi: "thiru@upi",
        receiverUpi: phone + "@upi",
        phone: phone,
        amount: amount,
        note: txnId || "UPI payment"
      })
    });

    const data = await res.json();

    if (!res.ok || data?.success === false) {
      if (statusBox) statusBox.textContent = data?.message || "பரிவர்த்தனை தோல்வியடைந்தது.";
      return;
    }

    clearNetworkError();

    const serverTxnId = data?.transaction?.txnId;
    const result = controller.startTransaction(serverTxnId, phone, amount);

    if (statusBox) {
      statusBox.textContent = data?.message || result.message;
    }

    await loadTransactions();
  } catch (err) {
    showNetworkError("சர்வருடன் இணைக்க முடியவில்லை.", statusBox);
  }
}

async function loadTransactions() {
  const historyBox = document.getElementById("historyBox") || document.getElementById("transactionHistory");
  try {
    const res = await fetch(`${API_BASE}/api/transactions`);
    const data = await res.json();
    clearNetworkError();

    if (historyBox) {
      const list = Array.isArray(data) ? data : data?.transactions || [];
      historyBox.textContent = list.length ? JSON.stringify(list, null, 2) : "பரிவர்த்தனைகள் இல்லை.";
    }
  } catch (err) {
    if (historyBox) {
      historyBox.textContent = "பரிவர்த்தனை பட்டியலை எடுக்க முடியவில்லை.";
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  const refreshBtn = document.getElementById("refreshBtn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", loadTransactions);
  }
  loadTransactions();
});