"use client";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { ConfirmDialog } from "./confirm-dialog";
import { DEFAULT_OTP_MESSAGE, otpMessageSchema, renderOtpMessage } from "~/lib/otp-message";
import { fetchAdminOtpMessage, updateAdminOtpMessage } from "~/server/otp-message.functions";

export function OtpMessageSettings() {
  const [template, setTemplate] = useState(DEFAULT_OTP_MESSAGE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    fetchAdminOtpMessage().then((value) => { if (active) setTemplate(value); })
      .catch(() => { if (active) setError("Could not load the message. Please retry."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry]);
  const parsed = otpMessageSchema.safeParse(template);
  async function save() {
    setSaving(true); setError(null); setSaved(false);
    try {
      await updateAdminOtpMessage({ data: { template, confirmed: true } });
      setTemplate(template.trim()); setConfirm(false); setSaved(true);
    } catch { setError("Could not save the message. Please retry."); }
    finally { setSaving(false); }
  }
  return <Card><CardHeader><CardTitle>WhatsApp sign-in message</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-celis-ink-secondary">Edit the message sent with sign-in codes. Include {"{{otp}}"} exactly once; Celis replaces it with the user's code.</p>
      <Label htmlFor="otp-template">Message</Label>
      <Textarea id="otp-template" value={template} maxLength={1000} rows={5} disabled={loading || saving}
        onChange={(event) => { setTemplate(event.target.value); setSaved(false); }} />
      {!parsed.success && <p role="alert" className="text-sm text-destructive">{parsed.error.issues[0].message}</p>}
      <div className="rounded-md border p-4"><p className="mb-2 text-sm font-medium">Preview (example code)</p>
        <p className="whitespace-pre-wrap text-sm">{parsed.success ? renderOtpMessage(template, "123456") : "Enter a valid message to preview it."}</p></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {saved && <p role="status" className="text-sm">Message saved.</p>}
      <div className="flex gap-2"><Button disabled={loading || saving || !parsed.success || !!error?.includes("load")}
        onClick={() => setConfirm(true)}>Review message</Button>
        <Button variant="outline" disabled={loading || saving} onClick={() => setRetry((value) => value + 1)}>Reload</Button>
        <Button variant="outline" disabled={loading || saving} onClick={() => { setTemplate(DEFAULT_OTP_MESSAGE); setSaved(false); }}>Use default</Button></div>
      <ConfirmDialog open={confirm} onOpenChange={(open) => { if (!saving) setConfirm(open); }} title="Update WhatsApp message?"
        description={`Future delivery attempts will use this message:\n\n${renderOtpMessage(template, "123456")}`}
        confirmLabel="Save message" loading={saving} onConfirm={save} />
    </CardContent></Card>;
}
