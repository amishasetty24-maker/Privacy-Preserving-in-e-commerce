import React, { useEffect, useState } from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import { ecommerceApi } from '../../api/client.ts';
import type { EcommerceUser, EligibleReturnOrder, ReturnRequestRecord } from '../../types/index.ts';

export const ReturnsPage: React.FC<{
  user: EcommerceUser;
  onBack: () => void;
}> = ({ user, onBack }) => {
  const [eligibleOrders, setEligibleOrders] = useState<EligibleReturnOrder[]>([]);
  const [returnRequests, setReturnRequests] = useState<ReturnRequestRecord[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [selectedItems, setSelectedItems] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const loadReturns = async () => {
    setErrorMessage('');
    try {
      const [eligible, requests] = await Promise.all([
        ecommerceApi.get<{ orders: EligibleReturnOrder[] }>('/returns/eligible-orders', true),
        ecommerceApi.get<{ return_requests: ReturnRequestRecord[] }>('/returns', true),
      ]);
      setEligibleOrders(eligible.orders);
      setReturnRequests(requests.return_requests);
      setSelectedOrderId((current) =>
        current && eligible.orders.some((order) => order.id === current)
          ? current
          : eligible.orders[0]?.id || ''
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to load return requests.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReturns();
  }, []);

  const selectedOrder = eligibleOrders.find((order) => order.id === selectedOrderId);

  const submitReturn = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');
    const items = Object.entries(selectedItems)
      .filter(([, quantity]) => quantity > 0)
      .map(([orderItemId, quantity]) => ({
        order_item_id: Number(orderItemId),
        quantity,
      }));
    if (!selectedOrderId || items.length === 0 || !reason.trim()) {
      setErrorMessage('Choose an eligible order, at least one item, and a return reason.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await ecommerceApi.post<{ return_request: ReturnRequestRecord }>(
        '/returns',
        {
          order_id: selectedOrderId,
          items,
          reason: reason.trim(),
          description: description.trim(),
        },
        true
      );
      setSuccessMessage(`Return request ${result.return_request.id} was submitted.`);
      setSelectedItems({});
      setReason('');
      setDescription('');
      await loadReturns();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to submit your return request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="max-w-5xl mx-auto px-6 py-10">
      <div className="flex items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display-store text-2xl font-semibold text-zinc-900">Returns</h1>
          <p className="text-sm text-zinc-600">Request a return for an eligible delivered order on {user.email}.</p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 border border-stone-300 rounded-lg text-sm"
        >
          <ArrowLeft className="w-4 h-4" /> My Orders
        </button>
      </div>

      {errorMessage && (
        <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 text-sm text-red-800">
          {errorMessage}
        </div>
      )}
      {successMessage && (
        <div role="status" className="mb-4 p-3 rounded-lg bg-emerald-50 text-sm text-emerald-800">
          {successMessage}
        </div>
      )}

      <form onSubmit={submitReturn} className="bg-white border border-stone-200 rounded-xl p-6 mb-8 space-y-5">
        <div className="flex items-center gap-2">
          <RotateCcw className="w-5 h-5 text-amber-700" />
          <h2 className="font-semibold text-zinc-900">New return request</h2>
        </div>
        {loading ? (
          <p className="text-sm text-zinc-500">Loading eligible orders...</p>
        ) : errorMessage ? null : eligibleOrders.length === 0 ? (
          <p className="text-sm text-zinc-600">
            No eligible orders. A return can be requested for delivered, paid orders with unreturned items.
          </p>
        ) : (
          <>
            <label className="block text-sm text-zinc-700">
              Delivered order
              <select
                value={selectedOrderId}
                onChange={(event) => {
                  setSelectedOrderId(event.target.value);
                  setSelectedItems({});
                }}
                className="mt-1 w-full px-3 py-2 border border-stone-300 rounded-lg bg-white"
              >
                {eligibleOrders.map((order) => (
                  <option value={order.id} key={order.id}>
                    {order.id} · {order.currency} {order.total_amount.toFixed(2)}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium text-zinc-800">Items and quantities to return</legend>
              {selectedOrder?.items.map((item) => (
                <label key={item.order_item_id} className="flex flex-wrap items-center justify-between gap-3 p-3 border border-stone-200 rounded-lg">
                  <span className="text-sm text-zinc-800">
                    {item.product_name} · ${item.unit_price.toFixed(2)} each · {item.remaining_quantity} remaining
                  </span>
                  <input
                    type="number"
                    min="0"
                    max={item.remaining_quantity}
                    value={selectedItems[item.order_item_id] || 0}
                    onChange={(event) => {
                      const quantity = Math.min(
                        item.remaining_quantity,
                        Math.max(0, Number(event.target.value) || 0)
                      );
                      setSelectedItems((current) => ({ ...current, [item.order_item_id]: quantity }));
                    }}
                    aria-label={`Quantity to return for ${item.product_name}`}
                    className="w-24 px-3 py-2 border border-stone-300 rounded-lg"
                  />
                </label>
              ))}
            </fieldset>
            <label className="block text-sm text-zinc-700">
              Return reason
              <input
                required
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 w-full px-3 py-2 border border-stone-300 rounded-lg"
                placeholder="Tell us why you are returning these items"
              />
            </label>
            <label className="block text-sm text-zinc-700">
              Additional details (optional)
              <textarea
                maxLength={2000}
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="mt-1 w-full px-3 py-2 border border-stone-300 rounded-lg"
              />
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 bg-zinc-900 text-white text-sm rounded-lg disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit return request'}
            </button>
          </>
        )}
      </form>

      <section className="space-y-4">
        <h2 className="font-semibold text-zinc-900">Your return requests</h2>
        {returnRequests.length === 0 ? (
          <p className="bg-white border border-stone-200 rounded-xl p-6 text-sm text-zinc-500">
            You do not have any return requests yet.
          </p>
        ) : (
          returnRequests.map((request) => (
            <article key={request.id} className="bg-white border border-stone-200 rounded-xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono-data text-sm font-semibold">{request.id}</p>
                  <p className="text-xs text-zinc-500">Order {request.order_id} · {new Date(request.created_at).toLocaleString()}</p>
                </div>
                <span className="text-xs font-semibold text-amber-800">{request.status}</span>
              </div>
              <p className="mt-3 text-sm text-zinc-700">Reason: {request.reason}</p>
              <div className="mt-2 text-sm text-zinc-600">
                {request.items.map((item) => (
                  <p key={item.id}>{item.product_name} × {item.quantity}</p>
                ))}
              </div>
              {request.refund_reference && (
                <p className="mt-2 text-xs text-zinc-600">
                  Simulated refund {request.refund_reference}: {request.refund_currency} {request.refund_amount?.toFixed(2)} · {request.refund_status}
                </p>
              )}
              <ol className="mt-3 border-t border-stone-100 pt-3 space-y-1">
                {request.history.map((entry, index) => (
                  <li key={`${entry.new_status}-${index}`} className="text-xs text-zinc-500">
                    {entry.new_status} · {new Date(entry.changed_at).toLocaleString()}
                    {entry.reason ? ` · ${entry.reason}` : ''}
                  </li>
                ))}
              </ol>
            </article>
          ))
        )}
      </section>
    </main>
  );
};
