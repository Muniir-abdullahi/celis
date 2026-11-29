"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Coins, Wallet, CheckCircle } from "lucide-react";
import { AdminTable } from "~/components/admin/admin-table";
import { PageHeader } from "~/components/admin/page-header";
import { ConfirmDialog } from "~/components/admin/confirm-dialog";
import { KpiCard } from "~/components/admin/kpi-card";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Pagination } from "~/components/ui/pagination";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import { formatPrice } from "~/lib/format";
import { prepareSettlement, approveSettlement, recordSettlementPayout, fetchSettlementDetails, startSettlementPayout, cancelSettlementPayout } from "~/server/marketing-settlements.functions";
import type { getSettlementReport, getSettlementDetails } from "~/server/marketing-settlement-queries.server";

type Data = Awaited<ReturnType<typeof getSettlementReport>>;
type Row = Data["rows"][number];
type Details = Awaited<ReturnType<typeof getSettlementDetails>>;
type Confirmation = { title: string; description: string; run: () => Promise<{ success: boolean; error?: string }> };
const date = (value: Date | string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Mogadishu" }) + " EAT";

export function SettlementReport({ data }: { data: Data }) {
  const router = useRouter();
  const [code, setCode] = useState(data.query.code), [month, setMonth] = useState(data.query.month);
  const [prepareCode, setPrepareCode] = useState(""), [prepareMonth, setPrepareMonth] = useState(data.lastClosedMonth);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [paying, setPaying] = useState<Row | null>(null), [reference, setReference] = useState(""), [method, setMethod] = useState<"bank_transfer" | "mobile_wallet">("bank_transfer"), [paidAt, setPaidAt] = useState("");
  const [cancelling, setCancelling] = useState<Row | null>(null), [cancelReason, setCancelReason] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null), [details, setDetails] = useState<Details | null>(null), [detailBusy, setDetailBusy] = useState(false);
  const request = useRef(0);
  const route = data.own ? "/admin/marketing/my-settlements" : "/admin/marketing/settlements";
  const go = (updates: Record<string, string>) => router.push(`${route}?${new URLSearchParams({ page: String(data.query.page), code: data.query.code, month: data.query.month, status: data.query.status, ...updates })}`);
  const load = async (id: string, page = 1) => {
    const current = ++request.current; setDetailId(id); setDetails(null); setDetailBusy(true); setError("");
    try { const result = await fetchSettlementDetails({ id, page }); if (current !== request.current) return; if (result.success) setDetails(result.data); else setError(result.error); }
    catch { if (current === request.current) setError("Could not load this statement."); } finally { if (current === request.current) setDetailBusy(false); }
  };
  const confirm = (value: Confirmation) => { setError(""); setConfirmation(value); };
  const exportPage = () => {
    const lines = [["Statement ID", "Representative", "Month", "Version", "Status", "Net USD cents", "Payout reference"], ...data.rows.map((row) => [row.id, row.code, row.month, row.version, row.status, row.netCents, row.reference ?? ""])];
    const csv = lines.map((line) => line.map((cell) => `"${String(typeof cell === "string" && /^[=+\-@\t\r]/.test(cell) ? "'" + cell : cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" })); const link = document.createElement("a"); link.href = url; link.download = `celis-statements-page-${data.query.page}.csv`; link.click(); URL.revokeObjectURL(url);
  };
  return <div className="space-y-6">
    <PageHeader title={data.own ? "My commission statements" : "Commission settlements"} description={data.own ? `Representative ${data.code ?? "profile not yet assigned"}` : "Prepare, approve and record confirmed monthly payouts."}
      action={<Button variant="outline" disabled={!data.rows.length} onClick={exportPage}>Export page (CSV)</Button>} />
    <p className="text-sm text-celis-ink-secondary">Calendar months use Africa/Mogadishu. Unpaid earnings and adjustments carry forward. Start the approved payout here before transferring externally, then record its confirmation. These actions do not send money. Leave uncertain transfers in progress until reconciled.</p>
    <div className="grid gap-4 sm:grid-cols-3"><KpiCard title="Prepared net in filter" value={formatPrice(Number(data.totals.prepared))} icon={Coins} /><KpiCard title="Approved unpaid in filter" value={formatPrice(Number(data.totals.approved))} icon={CheckCircle} /><KpiCard title="Paid in filter" value={formatPrice(Number(data.totals.paid))} icon={Wallet} /></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {data.own && !data.code && <p>Contact Operations to link your staff account to a representative profile.</p>}
    {data.canPrepare && <form className="flex flex-wrap items-end gap-3 rounded-md border border-celis-border p-4" onSubmit={(event) => { event.preventDefault(); confirm({ title: "Prepare this monthly statement?", description: `Prepare ${prepareMonth} for ${prepareCode}. Any open unpaid statement will be superseded if its month or included events change. Approval must then be obtained again.`, run: () => prepareSettlement({ code: prepareCode, month: prepareMonth, confirmed: true }) }); }}>
      <div><Label htmlFor="prepare-code">Representative code</Label><Input id="prepare-code" required maxLength={16} value={prepareCode} disabled={busy} onChange={(event) => setPrepareCode(event.target.value.toUpperCase().trim())} /></div>
      <div><Label htmlFor="prepare-month">Closed month</Label><Input id="prepare-month" type="month" max={data.lastClosedMonth} required value={prepareMonth} disabled={busy} onChange={(event) => setPrepareMonth(event.target.value)} /></div>
      <Button disabled={busy}>Review preparation</Button>
    </form>}
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); go({ code: data.own ? "" : code, month, page: "1" }); }}>
      {!data.own && <div><Label htmlFor="filter-code">Representative code</Label><Input id="filter-code" maxLength={16} placeholder="All representatives" value={code} onChange={(event) => setCode(event.target.value.toUpperCase().trim())} /></div>}
      <div><Label htmlFor="filter-month">Statement month</Label><Input id="filter-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></div>
      <Select value={data.query.status} onValueChange={(status) => go({ status, page: "1" })}><SelectTrigger className="w-44" aria-label="Statement status"><SelectValue /></SelectTrigger><SelectContent>{["open", "all", "prepared", "approved", "processing", "paid", "superseded"].map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent></Select>
      <Button variant="outline">Apply filters</Button>
    </form>
    <AdminTable rows={data.rows} keyExtractor={(row) => row.id} emptyMessage="No statements match these filters." columns={[
      { key: "month", header: "Statement", cell: (row) => <div><p>{row.month} · revision {row.version}</p><p className="text-xs text-celis-ink-secondary">{row.code}</p></div> },
      { key: "net", header: "Net amount", cell: (row) => <div>{formatPrice(row.netCents)}{row.netCents <= 0 && <p className="text-xs text-celis-ink-secondary">Carries forward</p>}</div> },
      { key: "status", header: "Status", cell: (row) => <span className="capitalize">{row.status}</span> },
      { key: "payment", header: "Confirmed payout", cell: (row) => row.reference ? <div><p>{row.reference}</p><p className="text-xs">{row.method} · {row.paidAt && date(row.paidAt)}</p></div> : "—" },
      { key: "actions", header: "Actions", cell: (row) => <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => load(row.id)}>View statement</Button>
        {data.canApprove && row.status === "prepared" && row.netCents > 0 && <Button size="sm" variant="outline" disabled={busy || row.preparedBy === data.actorId} title={row.preparedBy === data.actorId ? "A different staff member must approve" : undefined} onClick={() => confirm({ title: "Approve this statement?", description: `Approve ${formatPrice(row.netCents)} for ${row.code}, ${row.month}, revision ${row.version}. Reconcile its events with collected listing payments before confirming.`, run: () => approveSettlement({ id: row.id, confirmed: true }) })}>Approve</Button>}
        {data.canPay && row.status === "approved" && <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm({ title: "Start this payout?", description: `Reserve ${formatPrice(row.netCents)} for ${row.code} before making the external transfer. The statement will stay in progress until the payment is confirmed or Finance confirms no transfer occurred.`, run: () => startSettlementPayout({ id: row.id, confirmed: true }) })}>Start payout</Button>}
        {data.canPay && row.status === "processing" && <><Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(""); setPaying(row); setReference(""); setMethod("bank_transfer"); setPaidAt(""); }}>Record confirmed payout</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(""); setCancelling(row); setCancelReason(""); }}>Cancel uncompleted payout</Button></>}
      </div> },
    ]} />
    <Pagination page={data.query.page} totalPages={data.totalPages} onPageChange={(page) => go({ page: String(page) })} />
    <Dialog open={!!paying} onOpenChange={(open) => { if (!open && !busy) setPaying(null); }}><DialogContent><DialogHeader><DialogTitle>Record a confirmed external payout</DialogTitle><DialogDescription>Confirm that {paying && formatPrice(paying.netCents)} was transferred to {paying?.code}. This records the payment; it does not initiate a transfer.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault(); if (!paying) return;
        const input = { id: paying.id, amountCents: paying.netCents, method, reference, ...(paidAt ? { paidAt: new Date(paidAt).toISOString() } : {}), confirmed: true };
        confirm({ title: "Confirm payout was received?", description: `Record ${formatPrice(paying.netCents)} as paid by ${method.replaceAll("_", " ")} under ${reference}. A paid statement and its payout cannot be edited.`, run: () => recordSettlementPayout(input) });
      }}>
        <div className="space-y-2"><Label>Payment method</Label><Select value={method} disabled={busy} onValueChange={(value) => setMethod(value as typeof method)}><SelectTrigger aria-label="Payment method"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="bank_transfer">Bank transfer</SelectItem><SelectItem value="mobile_wallet">Mobile wallet</SelectItem></SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="payout-reference">Unique transfer reference</Label><Input id="payout-reference" required minLength={3} maxLength={100} disabled={busy} value={reference} onChange={(event) => setReference(event.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="payout-time">Payment time (optional; defaults to now)</Label><Input id="payout-time" type="datetime-local" step="1" disabled={busy} value={paidAt} onChange={(event) => setPaidAt(event.target.value)} /><p className="text-xs text-celis-ink-secondary">Uses your device time zone. Must be after payout start.</p></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setPaying(null)}>Cancel</Button><Button disabled={busy}>Review payout record</Button></DialogFooter>
      </form></DialogContent></Dialog>
    <Dialog open={!!cancelling} onOpenChange={(open) => { if (!open && !busy) setCancelling(null); }}><DialogContent><DialogHeader><DialogTitle>Cancel an uncompleted payout</DialogTitle><DialogDescription>Use only after confirming no funds were transferred. An uncertain provider outcome must stay in progress until reconciled. The statement will be superseded and will need preparation and approval again.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!cancelling) return; const id = cancelling.id; const reason = cancelReason;
        confirm({ title: "Confirm no transfer occurred?", description: `Cancel the uncompleted payout for ${cancelling.code}. Reason: ${reason}. This cannot undo an actual transfer.`, run: () => cancelSettlementPayout({ id, reason, unpaidConfirmed: true, confirmed: true }) });
      }}><div className="space-y-2"><Label htmlFor="cancel-payout-reason">Reason and reconciliation evidence</Label><Input id="cancel-payout-reason" minLength={10} maxLength={1000} required disabled={busy} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} /></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setCancelling(null)}>Keep in progress</Button><Button disabled={busy}>Review cancellation</Button></DialogFooter>
      </form></DialogContent></Dialog>
    <Dialog open={!!detailId} onOpenChange={(open) => { if (!open) { request.current++; setDetailId(null); setDetails(null); } }}><DialogContent className="sm:max-w-3xl"><DialogHeader><DialogTitle>Monthly commission statement</DialogTitle><DialogDescription>{details ? `${details.statement.month} · revision ${details.statement.version} · ${details.statement.status} · net ${formatPrice(details.statement.netCents)}. Includes unallocated prior earnings and adjustments through ${date(details.statement.asOf)}.` : "Loading statement…"}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <AdminTable rows={details?.rows ?? []} loading={detailBusy} keyExtractor={(row) => row.id} columns={[
        { key: "payment", header: "Payment", cell: (row) => <span className="break-all font-mono text-xs">{row.paymentId}</span> }, { key: "kind", header: "Event", cell: (row) => row.kind },
        { key: "amount", header: "Commission", cell: (row) => formatPrice(row.amountCents) }, { key: "date", header: "Event date", cell: (row) => date(row.createdAt) },
      ]} />{details?.payout && <p className="text-sm">Paid {formatPrice(details.payout.amountCents)} · {details.payout.reference} · {date(details.payout.paidAt)}</p>}
      {details && <Pagination page={details.page} totalPages={details.totalPages} onPageChange={(page) => detailId && load(detailId, page)} />}
    </DialogContent></Dialog>
    <ConfirmDialog open={!!confirmation} title={confirmation?.title ?? "Confirm"} description={confirmation?.description ?? ""} loading={busy} onOpenChange={(open) => { if (!open && !busy) setConfirmation(null); }} onConfirm={async () => {
      if (!confirmation || busy) return; setBusy(true); setError("");
      try { const result = await confirmation.run(); if (!result.success) { setError(result.error ?? "Could not save."); setConfirmation(null); return; } setConfirmation(null); setPaying(null); setCancelling(null); router.refresh(); }
      catch { setError("Could not save. Please reconcile the current statement and try again."); setConfirmation(null); } finally { setBusy(false); }
    }} />
  </div>;
}
