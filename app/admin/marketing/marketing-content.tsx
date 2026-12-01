"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AdminTable } from "~/components/admin/admin-table";
import { PageHeader } from "~/components/admin/page-header";
import { ConfirmDialog } from "~/components/admin/confirm-dialog";
import { ListingStatusBadge } from "~/components/admin/status-badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Pagination } from "~/components/ui/pagination";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import { createRepresentative, changeRepresentativeStatus, correctAttribution, changeRepresentativeCode } from "~/server/marketing-admin.functions";
import type { getMarketingAdminData } from "~/server/marketing-admin.server";

type Data = Awaited<ReturnType<typeof getMarketingAdminData>>;
type Customer = Data["customers"][number];
type Confirmation = { title: string; description: string; run: () => Promise<{ success: boolean; error?: string }> };

export function MarketingContent({ data }: { data: Data }) {
  const router = useRouter();
  const [query, setQuery] = useState(data.query.q), [customerQuery, setCustomerQuery] = useState(data.query.customerQuery);
  const [creating, setCreating] = useState(false), [email, setEmail] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null), [code, setCode] = useState(""), [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [editingRepresentative, setEditingRepresentative] = useState<Data["representatives"][number] | null>(null);
  const go = (updates: Record<string, string>) => {
    const params = new URLSearchParams({ ...Object.fromEntries(Object.entries(data.query).map(([key, value]) => [key, String(value)])), ...updates });
    router.push(`/admin/marketing?${params}`);
  };
  const confirm = (next: Confirmation) => { setError(""); setConfirmation(next); };
  const editCustomer = (row: Customer) => { setError(""); setCustomer(row); setCode(row.representativeCode ?? ""); setReason(""); };
  return <div className="space-y-6">
    <PageHeader title="Representatives" description="Manage representatives and their customers."
      action={data.canManage && <Button onClick={() => { setError(""); setEmail(""); setCreating(true); }}>Add representative</Button>} />
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <section className="space-y-4" aria-labelledby="representatives-heading">
      <h2 id="representatives-heading" className="text-lg font-semibold">Sales representatives</h2>
      <form className="flex flex-wrap gap-3" onSubmit={(event) => { event.preventDefault(); go({ q: query, page: "1" }); }}>
        <Input className="min-w-0 flex-1" aria-label="Search representatives" placeholder="Search name, email or code" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={120} />
        <Button variant="outline">Search</Button>
        <Select value={data.query.status} onValueChange={(status) => go({ status, page: "1" })}>
          <SelectTrigger className="w-40" aria-label="Representative status"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
        </Select>
      </form>
      <AdminTable rows={data.representatives} keyExtractor={(row) => row.id} emptyMessage="No representatives found. Add an existing staff member to get started." columns={[
        { key: "name", header: "Representative", cell: (row) => <div><p className="font-medium">{row.name ?? row.email}</p><p className="text-xs text-celis-ink-secondary">{row.email}{row.staffId ? ` · ${row.staffId}` : ""}</p></div> },
        { key: "code", header: "Code", cell: (row) => <span className="font-mono text-sm">{row.code}</span> },
        { key: "customers", header: "Attributed customers", cell: (row) => row.customers },
        { key: "status", header: "Status", cell: (row) => <ListingStatusBadge status={row.isActive ? "active" : "inactive"} /> },
        ...(data.canManage ? [{ key: "actions", header: "Actions", cell: (row: Data["representatives"][number]) => <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={busy || row.customers > 0} title={row.customers > 0 ? "Code editing is available only with no attributed customers" : "Edit representative code"} onClick={() => { setError(""); setEditingRepresentative(row); setCode(row.code.slice(0, 10)); }}>Edit code</Button><Button variant="outline" size="sm" disabled={busy} onClick={() => confirm({
          title: row.isActive ? "Deactivate representative?" : "Activate representative?",
          description: row.isActive ? `${row.code} will stop accepting registrations and earning new commission. Snapshots awaiting listing approval will be cancelled. Existing attribution and earlier earnings are retained.` : `${row.code} will accept registrations and qualify for future earnings. Cancelled commission snapshots will stay cancelled.`,
          run: () => changeRepresentativeStatus({ id: row.id, isActive: !row.isActive }),
        })}>{row.isActive ? "Deactivate" : "Activate"}</Button></div> }] : []),
      ]} />
      <Pagination page={data.query.page} totalPages={data.representativePages} onPageChange={(page) => go({ page: String(page) })} />
    </section>
    <section className="space-y-4" aria-labelledby="customers-heading">
      <h2 id="customers-heading" className="text-lg font-semibold">Customer attribution</h2>
      <form className="flex gap-3" onSubmit={(event) => { event.preventDefault(); go({ customerQuery, customersPage: "1" }); }}>
        <Input aria-label="Search customers" placeholder="Search customer name or email" maxLength={120} value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} />
        <Button variant="outline">Search</Button>
      </form>
      <AdminTable rows={data.customers} keyExtractor={(row) => row.id} columns={[
        { key: "name", header: "Customer", cell: (row) => <div><p className="font-medium">{row.name ?? row.email}</p><p className="text-xs text-celis-ink-secondary">{row.email}</p></div> },
        { key: "attribution", header: "Marketed by", cell: (row) => row.representativeCode ?? "Organic / unattributed" },
        { key: "source", header: "Source", cell: (row) => row.source === "admin_correction" ? "Admin correction" : row.source === "registration" ? "Registration" : "Existing account" },
        ...(data.canCorrect ? [{ key: "actions", header: "Actions", cell: (row: Customer) => <Button variant="outline" size="sm" onClick={() => editCustomer(row)}>Correct attribution</Button> }] : []),
      ]} />
      <Pagination page={data.query.customersPage} totalPages={data.customerPages} onPageChange={(page) => go({ customersPage: String(page) })} />
    </section>
    <Dialog open={creating || !!customer || !!editingRepresentative} onOpenChange={(open) => { if (!open && !busy) { setCreating(false); setCustomer(null); setEditingRepresentative(null); setError(""); } }}>
      <DialogContent><DialogHeader><DialogTitle>{creating ? "Add sales representative" : editingRepresentative ? "Edit representative code" : "Correct customer attribution"}</DialogTitle>
        <DialogDescription>{creating ? "Use an existing internal staff account. A short representative code will be generated." : editingRepresentative ? "Use REP- plus 6 characters (0–9, A–F). Codes can change only before customers are assigned." : `Correct attribution for ${customer?.name ?? customer?.email}. The reason and previous attribution will be recorded in the audit log.`}</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (creating) confirm({ title: "Add this representative?", description: `${email} will receive an active representative code. Their account permissions will stay unchanged.`, run: () => createRepresentative({ email }) });
        else if (editingRepresentative) confirm({ title: "Change representative code?", description: `${editingRepresentative.code} will change to ${code}. The previous code will stop working. This change is audited.`, run: () => changeRepresentativeCode({ id: editingRepresentative.id, code, confirmed: true }) });
        else if (customer) confirm({ title: "Confirm attribution correction?", description: `${customer.email} will be attributed to ${code || "organic registration"}. This is a permanent audit event.`, run: () => correctAttribution({ customerId: customer.id, representativeCode: code, reason }) });
      }}>
        {creating ? <div className="space-y-2"><Label htmlFor="staff-email">Staff email</Label><Input id="staff-email" type="email" required maxLength={255} value={email} disabled={busy} onChange={(event) => setEmail(event.target.value)} /></div> : <>
          <div className="space-y-2"><Label htmlFor="correction-code">Representative code</Label><Input id="correction-code" placeholder={editingRepresentative ? "REP-A108CD" : "Leave empty for organic"} required={!!editingRepresentative} maxLength={editingRepresentative ? 10 : 16} value={code} disabled={busy} onChange={(event) => setCode(event.target.value.toUpperCase().trim())} /></div>
          {!editingRepresentative &&
          <div className="space-y-2"><Label htmlFor="correction-reason">Reason</Label><Input id="correction-reason" required minLength={10} maxLength={1000} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} /></div>
          }
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => { setCreating(false); setCustomer(null); setEditingRepresentative(null); }}>Cancel</Button><Button disabled={busy}>Review change</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>
    <ConfirmDialog open={!!confirmation} onOpenChange={(open) => { if (!open && !busy) setConfirmation(null); }} title={confirmation?.title ?? "Confirm change"} description={confirmation?.description ?? ""} loading={busy}
      onConfirm={async () => {
        if (!confirmation || busy) return;
        setBusy(true); setError("");
        try {
          const result = await confirmation.run();
          if (!result.success) { setError(result.error ?? "The change could not be saved."); setConfirmation(null); return; }
          setConfirmation(null); setCreating(false); setCustomer(null); setEditingRepresentative(null); router.refresh();
        } catch { setError("The change could not be saved. Please try again."); setConfirmation(null); }
        finally { setBusy(false); }
      }} />
  </div>;
}
