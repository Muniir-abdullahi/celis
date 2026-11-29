"use client";
import { useRef, useState } from "react";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Button } from "~/components/ui/button";
import { checkRepresentativeCode } from "~/server/marketing-registration.functions";

export function MarketedByField({ value, onChange, disabled }: { value: string; onChange: (code: string) => void; disabled: boolean }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  return <div className="space-y-2">
    <Label htmlFor="representative-code">Marketed by <span className="font-normal text-celis-ink-secondary">(optional)</span></Label>
    <div className="flex gap-2">
      <Input id="representative-code" value={value} maxLength={16} placeholder="REP-XXXXXXXXXXXX" autoCapitalize="characters" disabled={disabled}
        aria-describedby="representative-help" onChange={(event) => { request.current++; setBusy(false); setMessage(""); onChange(event.target.value.toUpperCase().trim()); }} />
      <Button type="button" variant="outline" disabled={disabled || busy || !value} onClick={async () => {
        const current = ++request.current; setBusy(true); setMessage("");
        try {
          const result = await checkRepresentativeCode(value);
          if (current !== request.current) return;
          setMessage(result.success ? `Representative: ${result.data.name}` : result.error);
        } catch { if (current === request.current) setMessage("Could not check the code. Please try again."); }
        finally { if (current === request.current) setBusy(false); }
      }}>{busy ? "Checking…" : "Check"}</Button>
    </div>
    <p id="representative-help" className="text-xs text-celis-ink-secondary">Enter the code of the Celis representative who helped you register.</p>
    {message && <p role="status" className="text-sm">{message}</p>}
  </div>;
}
