'use client';

import { useState, useEffect, useCallback } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Loader2, Package, ShieldCheck, Clock, ChevronDown, ChevronUp, AlertCircle, MessageSquarePlus, FileWarning } from 'lucide-react';
import { toast } from 'sonner';
import type { ExternalOrder } from '@/lib/sync/order-sync';
import type {
  ContactExternalContext,
  CustomerTimelineEvent,
} from '@/lib/sync/crm-integration';
import {
  buildOrderReplySuggestion,
  type EnquiryType,
} from '@/lib/sync/enquiry-workflows';

interface Customer360Response extends ContactExternalContext {
  timeline?: CustomerTimelineEvent[];
}

interface Customer360PanelProps {
  contactId: string;
  compact?: boolean;
  conversationId?: string | null;
  customerName?: string | null;
  enquiryType?: EnquiryType;
  canWrite?: boolean;
  onDraft?: (text: string) => void;
}

function formatMoney(amount: number | null | undefined, currency = 'INR'): string {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return 'Unavailable';
  }
  return `${currency} ${Number(amount).toFixed(2)}`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Unavailable' : d.toLocaleString();
}

export function Customer360Panel({
  contactId,
  compact = false,
  conversationId = null,
  customerName = null,
  enquiryType = 'order_status',
  canWrite = false,
  onDraft,
}: Customer360PanelProps) {
  const [data, setData] = useState<Customer360Response | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [draftPreview, setDraftPreview] = useState<{ orderId: string; text: string } | null>(null);
  const [requestOrderId, setRequestOrderId] = useState<string | null>(null);
  const [requestType, setRequestType] = useState<'modification' | 'cancellation'>('modification');
  const [requestDetails, setRequestDetails] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkedOrderId, setLinkedOrderId] = useState<string | null>(null);

  const handlePrepareDraft = (ord: ExternalOrder) => {
    const suggestion = buildOrderReplySuggestion({
      enquiryType,
      order: ord,
      customerName,
    });
    setDraftPreview({ orderId: ord.id, text: suggestion.draftText });
    onDraft?.(suggestion.draftText);
  };

  const linkOrder = async (orderId: string) => {
    setLinking(true);
    try {
      const response = await fetch(`/api/conversations/${conversationId}/enquiry`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ linked_external_order_id: orderId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not link Core order.');
      setLinkedOrderId(orderId);
      toast.success('Core order linked.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not link Core order.');
    } finally { setLinking(false); }
  };

  const handleSubmitOrderRequest = async (ord: ExternalOrder) => {
    if (!requestDetails.trim() || submittingRequest) return;
    setSubmittingRequest(true);
    try {
      const res = await fetch('/api/orders/external/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversationId,
          contact_id: contactId,
          external_order_id: ord.id,
          request_type: requestType,
          requested_details: requestDetails.trim(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || 'Failed to record order request');
      }
      toast.success('Change request logged for staff review (Firebase order unchanged)');
      setRequestOrderId(null);
      setRequestDetails('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record request');
    } finally {
      setSubmittingRequest(false);
    }
  };

  const limit = compact ? 5 : 10;

  const fetchExternal = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);
    setError(null);
    try {
      const includeParam = compact ? '' : '&include=timeline';
      const res = await fetch(
        `/api/contacts/${encodeURIComponent(contactId)}/external?page=${page}&limit=${limit}${includeParam}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `Failed to load external context (${res.status})`);
      }
      const json = await res.json();
      setData(json.data as Customer360Response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load website order context');
    } finally {
      setLoading(false);
    }
  }, [contactId, compact, limit, page]);

  useEffect(() => {
    setPage(1);
    setExpandedOrderId(null);
  }, [contactId]);

  useEffect(() => {
    fetchExternal();
  }, [fetchExternal]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading website orders & identity...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
        <div className="flex items-center gap-1.5 font-medium">
          <AlertCircle className="h-3.5 w-3.5" />
          Failed to load external context
        </div>
        <p className="mt-1 opacity-90">{error}</p>
        <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={fetchExternal}>
          Retry
        </Button>
      </div>
    );
  }

  if (!data) return null;

  const { summary, orders, totalOrders, totalPages, timeline } = data;

  return (
    <div className="space-y-4">
      {/* Identity & 360 Summary */}
      <div className="rounded-lg border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            Firebase Identity
          </span>
          {summary.firebaseUid ? (
            <Badge variant={summary.hasVerifiedLink ? 'default' : 'secondary'} className="text-[10px]">
              {summary.verificationStatus || 'unverified'}
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px]">
              Not linked
            </Badge>
          )}
        </div>

        {summary.firebaseUid ? (
          <div className="mt-2 space-y-1 text-xs text-muted-foreground">
            <p className="truncate">
              <span className="text-foreground/80">UID:</span> {summary.firebaseUid}
            </p>
            <p className="truncate">
              <span className="text-foreground/80">Project:</span> {summary.firebaseProjectId || 'Unavailable'}
            </p>
            <div className="flex items-center justify-between pt-1 text-[11px]">
              <span>Orders: <strong className="text-foreground">{totalOrders}</strong></span>
              {summary.totalSpent !== null && (
                <span>Total: <strong className="text-foreground">{formatMoney(summary.totalSpent, summary.currency)}</strong></span>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            No linked Firebase customer account. Contacts are never merged automatically.
          </p>
        )}
      </div>

      {/* Website Order History */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Package className="h-3.5 w-3.5" />
            Website Orders ({totalOrders})
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1 text-[11px]">
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </Button>
              <span className="px-1 text-muted-foreground">{page}/{totalPages}</span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          )}
        </div>

        {orders.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
            No synchronized website orders for this contact.
          </div>
        ) : (
          <div className="space-y-2">
            {orders.map((ord: ExternalOrder) => {
              const isExpanded = expandedOrderId === ord.id;
              const isQaTest = ord.delivery_info?.is_qa_test === true;
              return (
                <div key={ord.id} className="rounded-lg border border-border bg-card p-2.5 text-xs">
                  <button
                    type="button"
                    className="flex w-full items-start justify-between gap-2 text-left"
                    onClick={() => setExpandedOrderId(isExpanded ? null : ord.id)}
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">
                        {ord.source_reference || ord.source_document_id}
                        {isQaTest && <Badge variant="destructive" className="ml-2 text-[10px]">QA TEST — DO NOT FULFIL</Badge>}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatDate(ord.source_created_at || ord.source_updated_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-medium text-foreground">
                        {formatMoney(ord.grand_total, ord.currency || 'INR')}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </div>
                  </button>

                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge variant="outline" className="text-[10px]">
                      Fulfillment: {ord.fulfillment_status || 'Unavailable'}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      Payment: {ord.payment_status || 'Unavailable'}
                    </Badge>
                  </div>

                  {isExpanded && (
                    <div className="mt-2.5 space-y-2 border-t border-border pt-2 text-[11px] text-muted-foreground">
                      <p className="truncate">
                        <span className="text-foreground/80">Firestore ID:</span> {ord.source_document_id}
                      </p>
                      <p>
                        <span className="text-foreground/80">Sync Status:</span> {ord.sync_status}
                      </p>
                      {ord.payment_method && (
                        <p>
                          <span className="text-foreground/80">Payment Method:</span> {ord.payment_method}
                        </p>
                      )}
                      {Array.isArray(ord.line_items) && ord.line_items.length > 0 && (
                        <div className="space-y-1">
                          <p className="font-medium text-foreground/80">Line Items:</p>
                          {ord.line_items.map((item, idx) => (
                            <div key={idx} className="flex justify-between gap-2">
                              <span className="truncate">
                                {item.name} {item.sku ? `(${item.sku})` : ''} × {item.qty}
                              </span>
                              <span className="shrink-0">
                                {formatMoney(item.line_total, ord.currency || 'INR')}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="grid grid-cols-3 gap-1 pt-1">
                        <span>Sub: {formatMoney(ord.subtotal, ord.currency || 'INR')}</span>
                        <span>Disc: {formatMoney(ord.discount, ord.currency || 'INR')}</span>
                        <span>Ship: {formatMoney(ord.delivery_fee, ord.currency || 'INR')}</span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => handlePrepareDraft(ord)}
                        >
                          <MessageSquarePlus className="mr-1 h-3 w-3" />
                          Prepare Reply
                        </Button>
                        {canWrite && conversationId && ord.sync_status === 'synced' && (
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" disabled={linking || linkedOrderId === ord.id}
                            onClick={() => void linkOrder(ord.id)}>
                            {linkedOrderId === ord.id ? 'Linked to enquiry' : 'Link to enquiry'}
                          </Button>
                        )}
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[10px]"
                            onClick={() =>
                              setRequestOrderId(requestOrderId === ord.id ? null : ord.id)
                            }
                          >
                            <FileWarning className="mr-1 h-3 w-3" />
                            Request Change/Cancel
                          </Button>
                        )}
                      </div>

                      {draftPreview?.orderId === ord.id && (
                        <div className="rounded border border-primary/30 bg-primary/5 p-2 text-[11px] text-foreground">
                          <p className="font-medium text-[10px] text-primary">
                            Draft for Review (not auto-sent):
                          </p>
                          <p className="mt-1 whitespace-pre-wrap">{draftPreview.text}</p>
                          <Button type="button" size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(draftPreview.text).then(() => toast.success('Draft copied.'), () => toast.error('Could not copy draft.'))}>Copy draft</Button>
                        </div>
                      )}

                      {requestOrderId === ord.id && (
                        <div className="space-y-1.5 rounded border border-border bg-muted/40 p-2">
                          <select
                            value={requestType}
                            onChange={(e) =>
                              setRequestType(e.target.value as 'modification' | 'cancellation')
                            }
                            className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
                          >
                            <option value="modification">Order Modification Request</option>
                            <option value="cancellation">Order Cancellation Request</option>
                          </select>
                          <textarea
                            value={requestDetails}
                            onChange={(e) => setRequestDetails(e.target.value)}
                            rows={2}
                            placeholder="Describe requested change (recorded for review; does not alter Firebase)..."
                            className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
                          />
                          <Button
                            type="button"
                            size="sm"
                            className="h-6 px-2 text-[10px]"
                            disabled={!requestDetails.trim() || submittingRequest}
                            onClick={() => handleSubmitOrderRequest(ord)}
                          >
                            {submittingRequest ? 'Saving...' : 'Submit for Review'}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Unified Timeline (Full Contact Detail View only) */}
      {!compact && timeline && (
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            Customer Timeline ({timeline.length})
          </div>
          {timeline.length === 0 ? (
            <p className="text-xs text-muted-foreground">No timeline events recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {timeline.map((evt) => (
                <div key={evt.id} className="rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{evt.title}</span>
                    <Badge variant="outline" className="text-[9px]">
                      {evt.origin === 'firebase_source'
                        ? 'Firebase'
                        : evt.origin === 'whatsapp'
                          ? 'WhatsApp'
                          : 'CRM'}
                    </Badge>
                  </div>
                  {evt.subtitle && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{evt.subtitle}</p>
                  )}
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {formatDate(evt.timestamp)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
