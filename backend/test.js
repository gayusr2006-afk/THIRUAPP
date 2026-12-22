async function run() {
  const sendRes = await fetch("http://localhost:3000/api/transactions/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "9876543210", amount: 100, note: "test" })
  });
  console.log("SEND STATUS:", sendRes.status);
  console.log("RAW TEXT:", await sendRes.clone().text());
  const sendData = await sendRes.json();
  console.log("SEND:", sendData);

  const txnId = sendData.txnId || sendData.transaction?.txnId || sendData.id || sendData.transaction?.id;
  if (!txnId) return;

  const undoRes = await fetch(`http://localhost:3000/api/transactions/undo/${txnId}`, {
    method: "POST"
  });
  const undoData = await undoRes.json();
  console.log("UNDO:", undoData);
}

run();