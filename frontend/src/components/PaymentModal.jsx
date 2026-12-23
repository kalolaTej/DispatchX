import { useState, useEffect } from "react";
import { X, CreditCard, ShieldCheck, Loader2, AlertCircle } from "lucide-react";
import api, { getErrorMessage } from "../api/client.js";

const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

export default function PaymentModal({ open, order, onClose, onSuccess }) {
  const [config, setConfig] = useState({ razorpayEnabled: false, keyId: null });
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setLoadingConfig(true);
    api
      .get("/api/payments/config")
      .then((res) => setConfig(res.data?.data || { razorpayEnabled: false }))
      .catch(() => setConfig({ razorpayEnabled: false }))
      .finally(() => setLoadingConfig(false));
  }, [open]);

  if (!open || !order) return null;

  const handleRazorpayPay = async () => {
    setError("");
    setProcessing(true);
    try {
      const sdkLoaded = await loadRazorpayScript();
      if (!sdkLoaded) {
        throw new Error("Could not load Razorpay Checkout SDK. Check your internet connection.");
      }

      const orderRes = await api.post("/api/payments/razorpay/order", { orderId: order.id });
      const rzpOrder = orderRes.data?.data;

      const options = {
        key: rzpOrder.keyId,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency || "INR",
        name: "DispatchX – Tomato",
        description: `Order ${rzpOrder.orderCode}`,
        order_id: rzpOrder.razorpayOrderId,
        prefill: {
          name: rzpOrder.customerName || "",
          email: rzpOrder.customerEmail || "",
          contact: rzpOrder.customerPhone || ""
        },
        theme: { color: "#e11d48" },
        handler: async (response) => {
          try {
            await api.post("/api/payments/razorpay/verify", {
              orderId: order.id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            });
            setProcessing(false);
            onSuccess("Payment verified & confirmed via Razorpay!");
          } catch (verifyErr) {
            setError(getErrorMessage(verifyErr));
            setProcessing(false);
          }
        },
        modal: {
          ondismiss: () => setProcessing(false)
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (resp) => {
        setError(resp?.error?.description || "Payment failed in Razorpay checkout.");
        setProcessing(false);
      });
      rzp.open();
    } catch (err) {
      setError(getErrorMessage(err));
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-rose-600">
              Secure Checkout • {order.orderCode}
            </p>
            <h3 className="mt-0.5 text-lg font-extrabold text-slate-900">
              Pay for {order.restaurant?.name || "Tomato Order"}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Order summary */}
        <div className="mt-4 space-y-1.5 rounded-xl bg-slate-50 p-4 text-sm">
          {(order.items || []).map((item, idx) => (
            <div key={idx} className="flex justify-between text-slate-600">
              <span>
                {item.quantity}x {item.name}
              </span>
              <span>₹{item.price * item.quantity}</span>
            </div>
          ))}
          <div className="flex justify-between text-slate-600">
            <span>Delivery Fee</span>
            <span>₹{order.deliveryFee ?? 40}</span>
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900">
            <span>Total Payable</span>
            <span>₹{order.total}</span>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-5 space-y-3">
          {loadingConfig ? (
            <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Preparing secure payment...
            </div>
          ) : (
            <>
              <button
                type="button"
                disabled={!config.razorpayEnabled || processing}
                onClick={handleRazorpayPay}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {processing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                Pay ₹{order.total} securely with Razorpay
              </button>

              {!config.razorpayEnabled && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Payment gateway is currently unavailable. Configure Razorpay keys on the server to
                  accept payments.
                </p>
              )}
            </>
          )}
        </div>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5" />
          Protected by Razorpay &amp; server-side HMAC-SHA256 verification
        </p>
      </div>
    </div>
  );
}
