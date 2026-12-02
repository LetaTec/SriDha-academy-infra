// A purchase is reported once per payment. The same payment can reach the
// code more than once (a double click, a repeated callback, the page being
// reopened), and Google counts every purchase event as revenue.
//
// transaction_id is the payment's own id, which is unique. It is remembered
// for this page (memory) and across tabs and visits (storage, the last 100),
// and Google itself also ignores a repeated transaction_id.

const STORAGE_KEY = 'sridha.analytics.purchases';
const KEEP = 100;

const seen = new Set<string>();

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const readStored = (): string[] => {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
};

// True the first time a payment is seen, false after that. Remembers it.
export const claimPurchase = (transactionId: string) => {
  if (seen.has(transactionId)) return false;
  const stored = readStored();
  if (stored.includes(transactionId)) {
    seen.add(transactionId);
    return false;
  }
  seen.add(transactionId);
  try {
    storage()?.setItem(
      STORAGE_KEY,
      JSON.stringify([...stored, transactionId].slice(-KEEP)),
    );
  } catch {
    // remembered for this page only
  }
  return true;
};

export const clearPurchaseMemory = () => {
  seen.clear();
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    // nothing stored
  }
};
