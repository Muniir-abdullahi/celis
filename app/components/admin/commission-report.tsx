"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Coins, Undo2, Wallet } from "lucide-react";
import { PageHeader } from "~/components/admin/page-header";
import { AdminTable } from "~/components/admin/admin-table";
import { KpiCard } from "~/components/admin/kpi-card";
import { ConfirmDialog } from "~/components/admin/confirm-dialog";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Pagination } from "~/components/ui/pagination";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import { formatPrice } from "~/lib/format";
import { parseHundredths } from "~/lib/marketing-commissions";
import { fetchCommissionHistory, recordCommissionRefund, saveCommissionRate } from "~/server/marketing-commissions.functions";
import type { getCommissionReport, getCommissionHistory } from "~/server/marketing-commission-queries.server";

type Data = Awaited<ReturnType<typeof getCommissionReport>>;
type Row = Data["rows"][number];
type History = Awaited<ReturnType<typeof getCommissionHistory>>;
type Confirmation = { title: string; description: string; run: () => Promise<{ success: boolean; error?: string }> };
const utc = (value: Date | string) => new Date(value).toISOString().replace("T", " ").slice(0, 19) + " UTC";

export function CommissionReport({ data }: { data: Data }) {
  const router = useRouter();
  const [from, setFrom] = useState(data.query.from), [to, setTo] = useState(data.query.to), [code, setCode] = useState(data.query.code);
  const [rate, setRate] = useState(String(data.rateBps / 100)), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [refund, setRefund] = useState<Row | null>(null), [amount, setAmount] = useState(""), [reference, setReference] = useState(""), [reason, setReason] = useState("");
  const [kind, setKind] = useState<"refund" | "chargeback">("refund"), [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [historyPayment, setHistoryPayment] = useState<string | null>(null), [history, setHistory] = useState<History | null>(null), [historyBusy, setHistoryBusy] = useState(false);
  const historyRequest = useRef(0);
  const route = data.own ? "/admin/marketing/my-commissions" : "/admin/marketing/commissions";
  const go = (page: number, filters = data.query) => router.push(`${route}?${new URLSearchParams({ page: String(page), from: filters.from, to: filters.to, ...(data.own ? {} : { code: filters.code }) })}`);
  const loadHistory = async (paymentId: string, page = 1) => {
    const request = ++historyRequest.current; setHistoryPayment(paymentId); setHistoryBusy(true); setHistory(null); setError("");
    try {
      const result = await fetchCommissionHistory({ paymentId, page });
      if (request !== historyRequest.current) return;
      if (result.success) setHistory(result.data); else setError(result.error);
    } catch { if (request === historyRequest.current) setError("Could not load transaction history."); }
    finally { if (request === historyRequest.current) setHistoryBusy(false); }
  };
  const exportPage = () => {
    const lines = [["Payment", "Listing", "Representative", "Collected fee cents", "Rate bps", "Earned cents", "Reversed cents", "Status", "Snapshot date UTC"],
      ...data.rows.map((row) => [row.paymentId, row.listingId, row.code, row.feeCents, row.rateBps, row.creditedCents, row.reversedCents, row.status, utc(row.createdAt)])];
    const csv = lines.map((line) => line.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `celis-commissions-page-${data.query.page}.csv`; anchor.click(); URL.revokeObjectURL(url);
  };
  return <div className="space-y-6">
    <PageHeader title={data.own ? "My commissions" : "Sales commissions"} description={data.own ? `Representative ${data.code ?? "profile not yet assigned"}` : "Collected listing fees and commission earnings."}
      action={<Button variant="outline" onClick={exportPage} disabled={!data.rows.length}>Export page (CSV)</Button>} />
    <p className="text-sm text-celis-ink-secondary">Payment cohort in UTC: totals show commission earnings and reversals before settlement payouts. {data.canReadSettlements && <Link className="text-celis-primary underline" href={data.own ? "/admin/marketing/my-settlements" : "/admin/marketing/settlements"}>View statements and confirmed payouts</Link>}</p>
    {data.own && !data.code && <p>Contact Operations to link your staff account to a representative profile.</p>}
    <div className="grid gap-4 sm:grid-cols-3">
      <KpiCard title="Earned" value={formatPrice(Number(data.summary.credited))} icon={Coins} />
      <KpiCard title="Reversed" value={formatPrice(Number(data.summary.reversed))} icon={Undo2} />
      <KpiCard title="Net commission before payouts" value={formatPrice(Number(data.summary.credited) - Number(data.summary.reversed))} icon={Wallet} />
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); if (from > to) { setError("Choose an end date on or after the start date."); return; } go(1, { ...data.query, from, to, code }); }}>
      <div><Label htmlFor="commission-from">Payment from (UTC)</Label><Input id="commission-from" type="date" value={from} required onChange={(event) => setFrom(event.target.value)} /></div>
      <div><Label htmlFor="commission-to">Payment through (UTC)</Label><Input id="commission-to" type="date" value={to} required onChange={(event) => setTo(event.target.value)} /></div>
      {!data.own && <div><Label htmlFor="commission-code">Representative code</Label><Input id="commission-code" maxLength={16} value={code} placeholder="All representatives" onChange={(event) => setCode(event.target.value.toUpperCase().trim())} /></div>}
      <Button variant="outline">Apply filters</Button>
    </form>
    {data.canConfigure && <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault(); setError("");
      try { const rateBps = parseHundredths(rate); if (rateBps > 10000) throw new Error("Rate must be between 0% and 100%.");
        setConfirmation({ title: "Change commission rate?", description: `Use ${rateBps / 100}% for future confirmed payments. Existing snapshots and earnings retain their rate.`, run: () => saveCommissionRate({ rateBps, previousRateBps: data.rateBps, confirmed: true }) });
      } catch (error) { setError(error instanceof Error ? error.message : "Invalid rate."); }
    }}><div><Label htmlFor="commission-rate">Rate for future payments (%)</Label><Input id="commission-rate" type="number" min="0" max="100" step="0.01" value={rate} required disabled={busy} onChange={(event) => setRate(event.target.value)} /></div><Button variant="outline" disabled={busy}>Review rate</Button></form>}
    <AdminTable rows={data.rows} keyExtractor={(row) => row.paymentId} emptyMessage="No commission payments in this period." columns={[
      { key: "payment", header: "Payment", cell: (row) => <div><p className="font-mono text-xs break-all">{row.paymentId}</p><p className="text-xs text-celis-ink-secondary">{utc(row.createdAt)}</p></div> },
      { key: "rep", header: "Representative", cell: (row) => row.code },
      { key: "fee", header: "Collected fee / rate", cell: (row) => `${formatPrice(row.feeCents)} · ${row.rateBps / 100}%` },
      { key: "earned", header: "Earned / reversed", cell: (row) => `${formatPrice(row.creditedCents)} / ${formatPrice(row.reversedCents)}` },
      { key: "status", header: "Status", cell: (row) => row.status === "earned" ? row.creditedCents > 0 && row.reversedCents === row.creditedCents ? "Fully reversed" : "Earned" : row.status === "cancelled" ? "Cancelled before earning" : "Awaiting listing approval" },
      { key: "actions", header: "Actions", cell: (row) => <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => loadHistory(row.paymentId)}>History</Button>{data.canRecordRefund && row.refundedFeeCents < row.feeCents && <Button variant="outline" size="sm" onClick={() => { setError(""); setRefund(row); setAmount(""); setReference(""); setReason(""); setKind("refund"); }}>Record refund</Button>}</div> },
    ]} />
    <Pagination page={data.query.page} totalPages={data.totalPages} onPageChange={(page) => go(page)} />
    <Dialog open={!!refund} onOpenChange={(open) => { if (!open && !busy) setRefund(null); }}><DialogContent><DialogHeader><DialogTitle>Record confirmed refund or chargeback</DialogTitle><DialogDescription>This adjusts commission only. Verify the refund with the payment provider first. This action does not transfer money.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault(); if (!refund) return; setError("");
        try { const feeCents = parseHundredths(amount); const paymentId = refund.paymentId;
          setConfirmation({ title: "Confirm commission adjustment?", description: `Record a ${formatPrice(feeCents)} ${kind} under ${reference}. The commission reversal will use the original rate and cumulative refunds.`, run: () => recordCommissionRefund({ paymentId, feeCents, reference, reason, kind, confirmed: true }) });
        } catch (error) { setError(error instanceof Error ? error.message : "Invalid amount."); }
      }}>
        <div className="space-y-2"><Label>Adjustment type</Label><Select value={kind} onValueChange={(value) => setKind(value as typeof kind)} disabled={busy}><SelectTrigger aria-label="Adjustment type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="refund">Refund</SelectItem><SelectItem value="chargeback">Chargeback</SelectItem></SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="refund-amount">Refunded listing fee (USD)</Label><Input id="refund-amount" type="number" min="0.01" max={refund ? (refund.feeCents - refund.refundedFeeCents) / 100 : undefined} step="0.01" required value={amount} disabled={busy} onChange={(event) => setAmount(event.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="refund-reference">Provider refund reference</Label><Input id="refund-reference" minLength={3} maxLength={100} required value={reference} disabled={busy} onChange={(event) => setReference(event.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="refund-reason">Reason</Label><Input id="refund-reason" minLength={10} maxLength={1000} required value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} /></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setRefund(null)}>Cancel</Button><Button disabled={busy}>Review adjustment</Button></DialogFooter>
      </form></DialogContent></Dialog>
    <Dialog open={!!historyPayment} onOpenChange={(open) => { if (!open) { historyRequest.current++; setHistoryPayment(null); setHistory(null); } }}><DialogContent><DialogHeader><DialogTitle>Commission history</DialogTitle><DialogDescription>Append-only earnings and confirmed adjustments for this payment.</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <AdminTable rows={history?.rows ?? []} loading={historyBusy} keyExtractor={(row) => row.id} emptyMessage="No earning or adjustment events yet." columns={[
        { key: "kind", header: "Event", cell: (row) => row.kind }, { key: "amount", header: "Commission", cell: (row) => formatPrice(row.amountCents) },
        { key: "refund", header: "Fee refunded", cell: (row) => formatPrice(row.feeRefundCents) }, { key: "date", header: "Date", cell: (row) => utc(row.createdAt) },
      ]} />{history && <Pagination page={history.page} totalPages={history.totalPages} onPageChange={(page) => historyPayment && loadHistory(historyPayment, page)} />}
    </DialogContent></Dialog>
    <ConfirmDialog open={!!confirmation} onOpenChange={(open) => { if (!open && !busy) setConfirmation(null); }} title={confirmation?.title ?? "Confirm"} description={confirmation?.description ?? ""} loading={busy} onConfirm={async () => {
      if (!confirmation || busy) return; setBusy(true); setError("");
      try { const result = await confirmation.run(); if (!result.success) { setError(result.error ?? "Could not save."); setConfirmation(null); return; } setRefund(null); setConfirmation(null); router.refresh(); }
      catch { setError("Could not save the change. Try again."); setConfirmation(null); } finally { setBusy(false); }
    }} />
  </div>;
}
