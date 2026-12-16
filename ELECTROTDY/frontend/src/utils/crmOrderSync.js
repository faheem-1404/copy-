// Signal that a Core document is ready to read. The server independently
// verifies ownership and obtains status, totals and timestamps from Firestore.
export async function requestCoreOrderSync(auth, orderId) {
  try {
    const token = await auth.currentUser?.getIdToken?.();
    if (!token) return;
    await fetch('/api/crm-order-sync', {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ orderId }),
    });
  } catch {
    // Core persistence already succeeded. An authorized worker can resignal the document.
  }
}
