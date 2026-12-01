"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { PageHeader } from "~/components/admin/page-header";
import { WaafiGatewaySettings } from "~/components/admin/waafi-gateway-settings";
import { OtpMessageSettings } from "~/components/admin/otp-message-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Skeleton } from "~/components/ui/skeleton";
import {
  fetchPlatformConfigSection,
  updateAdminPlatformConfig,
  runAdminExpirySweep,
} from "~/server/admin.functions";
import { formatDate, formatRelativeDate } from "~/lib/format";
import {
  DEFAULT_LISTING_TIERS,
  type ListingTiersConfig,
  type PricingTier,
} from "~/lib/pricing";

type SettingsTab = "fees" | "waafi" | "whatsapp" | "features" | "pricing" | "audit";

const PLATFORM_CURRENCY = "USD";
const MAX_COMMISSION_BPS = 5000; // 50%

function toDateTimeLocal(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

interface ConfigItem {
  key: string;
  value: string | number | boolean | object;
  defaultValue: string | number | boolean | object;
  updatedAt: Date | null;
  updatedBy: string | null;
  description: string | null;
  effectiveFrom: Date | null;
  effectiveUntil: Date | null;
}

const LABELS: Record<string, string> = {
  platform_monetization_model: "Monetization model",
  listing_fee_cents: "Listing fee",
  commission_bps: "Sales commission",
  featured_listing_fee_cents: "Featured listing fee",
  local_pickup_enabled: "Local pickup",
  platform_shipping_enabled: "Platform shipping",
  commission_model_enabled: "Commission model",
  evc_enabled: "EVC wallet",
  premier_wallet_enabled: "Premier wallet",
  edahab_enabled: "edahab wallet",
  bank_transfer_payouts_enabled: "Bank transfer payouts",
  listing_tiers: "Listing pricing tiers",
};

const HELPERS: Record<string, string> = {
  platform_monetization_model:
    "Fixed Only charges listing fees; Commission Only takes a sale percentage; Hybrid uses both.",
  listing_fee_cents: "Fixed fee charged when a seller publishes or renews a listing.",
  commission_bps:
    "Percentage charged only when an order reaches the business-defined completed status.",
  featured_listing_fee_cents:
    "One-time fee charged when a seller features a listing for 7 days.",
  local_pickup_enabled: "Allow buyers to pick up items directly from the seller.",
  platform_shipping_enabled: "Enable platform-managed shipping options.",
  commission_model_enabled:
    "Enable commission-on-sale as a charging model. Requires the commission percentage to be set.",
  evc_enabled: "Accept EVC wallet payments.",
  premier_wallet_enabled: "Accept Premier wallet payments.",
  edahab_enabled: "Accept edahab wallet payments.",
  bank_transfer_payouts_enabled: "Allow sellers to receive payouts via bank transfer.",
  listing_tiers: "Price bands used to calculate listing fees and expiry durations.",
};

const FINANCIAL_KEYS = new Set([
  "listing_fee_cents",
  "commission_bps",
  "featured_listing_fee_cents",
  "commission_model_enabled",
  "bank_transfer_payouts_enabled",
]);

function isListingTiersConfig(value: unknown): value is ListingTiersConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "tiers" in value &&
    Array.isArray((value as ListingTiersConfig).tiers)
  );
}

function formatCurrency(cents: number, currency = PLATFORM_CURRENCY): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(cents / 100);
}

function bpsToPercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

function centsToDollars(cents: number | null): string {
  if (cents === null || Number.isNaN(cents)) return "";
  return (cents / 100).toFixed(2);
}

function dollarsToCents(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = parseFloat(trimmed);
  if (Number.isNaN(parsed)) return null;
  return Math.round(parsed * 100);
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b))
    return true;
  if (
    (typeof a === "object" && a !== null) ||
    (typeof b === "object" && b !== null)
  ) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

export function SettingsContent({ initialConfigs }: { initialConfigs: ConfigItem[] }) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("fees");
  const [configs, setConfigs] = useState<ConfigItem[]>(initialConfigs);
  const [sectionLoading, setSectionLoading] = useState(false);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>(
    () => Object.fromEntries(initialConfigs.map((config) => [config.key, config.value]))
  );
  const [effectiveDates, setEffectiveDates] = useState<
    Record<string, { from: string; until: string }>
  >(() =>
    Object.fromEntries(
      initialConfigs.map((config) => [
        config.key,
        {
          from: toDateTimeLocal(config.effectiveFrom),
          until: toDateTimeLocal(config.effectiveUntil),
        },
      ])
    )
  );
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmFeesOpen, setConfirmFeesOpen] = useState(false);

  const loadActiveSection = useCallback(async (tab: SettingsTab) => {
    if (tab === "waafi" || tab === "whatsapp") {
      setConfigs([]);
      setSectionLoading(false);
      setSectionError(null);
      return;
    }
    setSectionLoading(true);
    setSectionError(null);
    try {
      const nextConfigs = await fetchPlatformConfigSection({ data: { section: tab } });
      setConfigs(nextConfigs as ConfigItem[]);
    } catch (cause) {
      setConfigs([]);
      setSectionError(cause instanceof Error ? cause.message : "Could not load settings.");
    } finally {
      setSectionLoading(false);
    }
  }, []);

  const changeTab = (value: string) => {
    const tab = value as SettingsTab;
    setActiveTab(tab);
    setSaved(false);
    void loadActiveSection(tab);
  };

  // Sync local state with refreshed loader data for fields the user is not
  // currently editing. This keeps saved values reflected after invalidate().
  useEffect(() => {
    setValues((prev) => {
      const next: Record<string, unknown> = { ...prev };
      for (const config of configs) {
        if (touched.has(config.key)) continue;
        next[config.key] = config.value;
      }
      return next;
    });
    setEffectiveDates((prev) => {
      const next: Record<string, { from: string; until: string }> = { ...prev };
      for (const config of configs) {
        if (touched.has(config.key)) continue;
        next[config.key] = {
          from: toDateTimeLocal(config.effectiveFrom),
          until: toDateTimeLocal(config.effectiveUntil),
        };
      }
      return next;
    });
  }, [configs, touched]);
  const [sweepLoading, setSweepLoading] = useState(false);
  const [sweepResult, setSweepResult] = useState<{ expiredCount: number } | null>(
    null
  );
  const [confirm, setConfirm] = useState<{
    open: boolean;
    key: string;
    value: string | number | boolean | Record<string, unknown>;
    from: string;
    until: string;
  }>({ open: false, key: "", value: "", from: "", until: "" });

  const configMap = useMemo(
    () => new Map(configs.map((c) => [c.key, c])),
    [configs]
  );

  const validateTiers = (value: unknown): string | null => {
    if (!isListingTiersConfig(value)) return "Invalid tier configuration.";
    for (const tier of value.tiers) {
      if (!Number.isInteger(tier.minCents) || tier.minCents < 0) {
        return `Tier ${tier.label}: min price must be a whole number of cents.`;
      }
      if (tier.maxCents !== null && (!Number.isInteger(tier.maxCents) || tier.maxCents < 0)) {
        return `Tier ${tier.label}: max price must be a whole number of cents or empty.`;
      }
      if (!Number.isInteger(tier.feeCents) || tier.feeCents < 0) {
        return `Tier ${tier.label}: fee must be a whole number of cents.`;
      }
      if (!Number.isInteger(tier.expiryDays) || tier.expiryDays < 1) {
        return `Tier ${tier.label}: expiry days must be at least 1.`;
      }
      if (tier.maxCents !== null && tier.minCents > tier.maxCents) {
        return `Tier ${tier.label}: min price cannot be greater than max price.`;
      }
    }
    // Check for gaps and overlaps between consecutive tiers.
    const sorted = [...value.tiers].sort((a, b) => a.minCents - b.minCents);
    for (let i = 1; i < sorted.length; i++) {
      const prevMax = sorted[i - 1].maxCents;
      const currMin = sorted[i].minCents;
      if (prevMax === null) {
        return `Tier ${sorted[i - 1].label}: only the last tier can have no max price.`;
      }
      if (currMin !== prevMax + 1) {
        return `Tiers must be contiguous with no gaps or overlaps (after ${sorted[i - 1].label}).`;
      }
    }
    return null;
  };

  const validate = (key: string, value: unknown): string | null => {
    if (key === "listing_fee_cents") {
      const n = Number(value);
      if (Number.isNaN(n) || n < 0) return "Listing fee must be a non-negative amount.";
      if (!Number.isInteger(n)) return "Listing fee must be a whole number of cents.";
    }
    if (key === "commission_bps") {
      const n = Number(value);
      if (Number.isNaN(n) || n < 0) return "Commission must be non-negative.";
      if (!Number.isInteger(n)) return "Commission must be a whole number of basis points.";
      if (n > MAX_COMMISSION_BPS)
        return `Commission cannot exceed ${bpsToPercent(MAX_COMMISSION_BPS)}.`;
    }
    if (key === "featured_listing_fee_cents") {
      const n = Number(value);
      if (Number.isNaN(n) || n < 0) return "Featured fee must be a non-negative amount.";
      if (!Number.isInteger(n)) return "Featured fee must be a whole number of cents.";
    }
    if (key === "listing_tiers") {
      return validateTiers(value);
    }
    return null;
  };

  const validateDependencies = (
    allValues: Record<string, unknown>
  ): Record<string, string | null> => {
    const deps: Record<string, string | null> = {};
    const commissionEnabled = Boolean(allValues.commission_model_enabled);
    const bps = Number(allValues.commission_bps);
    if (commissionEnabled && (Number.isNaN(bps) || bps <= 0)) {
      deps.commission_model_enabled =
        "Enable commission only after setting a commission percentage greater than 0.";
      deps.commission_bps =
        "Commission must be greater than 0 when the commission model is enabled.";
    }
    return deps;
  };

  const handleChange = (key: string, value: unknown) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: validate(key, value) }));
    setTouched((prev) => new Set(prev).add(key));
    setSaved(false);
  };

  const confirmSave = (key: string) => {
    const value = values[key] as string | number | boolean | Record<string, unknown>;
    const fieldError = validate(key, value);
    const depErrors = validateDependencies(values);
    if (fieldError || depErrors[key]) {
      setErrors((e) => ({ ...e, [key]: fieldError ?? depErrors[key] }));
      return;
    }
    const dates = effectiveDates[key] ?? { from: "", until: "" };
    if (FINANCIAL_KEYS.has(key)) {
      setConfirm({ open: true, key, value, from: dates.from, until: dates.until });
    } else {
      doSave(key, value, dates.from, dates.until);
    }
  };

  const doSave = async (
    key: string,
    value: string | number | boolean | Record<string, unknown>,
    effectiveFrom?: string,
    effectiveUntil?: string
  ) => {
    setLoading(true);
    setSaved(false);
    try {
      await updateAdminPlatformConfig({
        data: {
          key,
          value,
          effectiveFrom: effectiveFrom || undefined,
          effectiveUntil: effectiveUntil || undefined,
        },
      });
      await loadActiveSection(activeTab);
      setTouched((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setSaved(true);
    } finally {
      setLoading(false);
      setConfirm((c) => ({ ...c, open: false }));
    }
  };

  const handleSaveAll = async () => {
    const nextErrors: Record<string, string | null> = {};
    for (const { key } of configs) {
      nextErrors[key] = validate(key, values[key]);
    }
    const depErrors = validateDependencies(values);
    for (const key of Object.keys(depErrors)) {
      if (depErrors[key]) nextErrors[key] = depErrors[key];
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setLoading(true);
    setSaved(false);
    try {
      await Promise.all(
        configs.map(({ key }) => {
          const value = values[key];
          const dates = effectiveDates[key] ?? { from: "", until: "" };
          return updateAdminPlatformConfig({
            data: {
              key,
              value: value as string | number | boolean | Record<string, unknown>,
              effectiveFrom: dates.from || undefined,
              effectiveUntil: dates.until || undefined,
            },
          });
        })
      );
      await loadActiveSection(activeTab);
      setTouched(new Set());
      setSaved(true);
    } finally {
      setLoading(false);
      setConfirmFeesOpen(false);
    }
  };

  const handleSweep = async () => {
    setSweepLoading(true);
    setSweepResult(null);
    try {
      const result = await runAdminExpirySweep();
      setSweepResult(result);
    } finally {
      setSweepLoading(false);
    }
  };

  const tiersValue = values.listing_tiers;
  const tiersConfig = isListingTiersConfig(tiersValue)
    ? tiersValue
    : DEFAULT_LISTING_TIERS;

  const updateTier = (idx: number, patch: Partial<PricingTier>) => {
    setValues((v) => {
      const current = isListingTiersConfig(v.listing_tiers)
        ? v.listing_tiers
        : DEFAULT_LISTING_TIERS;
      const tiers = current.tiers.map((t, i) =>
        i === idx ? { ...t, ...patch } : t
      );
      return { ...v, listing_tiers: { ...current, tiers } };
    });
  };

  const resetTiers = () => {
    setValues((v) => ({ ...v, listing_tiers: DEFAULT_LISTING_TIERS }));
  };

  const handleSaveTiers = async () => {
    const value = values.listing_tiers;
    const fieldError = validate("listing_tiers", value);
    if (fieldError) {
      setErrors((e) => ({ ...e, listing_tiers: fieldError }));
      return;
    }
    setLoading(true);
    setSaved(false);
    try {
      await updateAdminPlatformConfig({
        data: {
          key: "listing_tiers",
          value: value as string | number | boolean | Record<string, unknown>,
        },
      });
      await loadActiveSection(activeTab);
      setTouched((prev) => {
        const next = new Set(prev);
        next.delete("listing_tiers");
        return next;
      });
      setSaved(true);
    } finally {
      setLoading(false);
    }
  };

  const feeConfigs = configs.filter(
    (c) => c.key === "listing_fee_cents" || c.key === "commission_bps"
  );
  const featureConfigs = configs.filter(
    (c) =>
      c.key !== "listing_fee_cents" &&
      c.key !== "commission_bps" &&
      c.key !== "listing_tiers"
  );

  const renderInput = (config: ConfigItem) => {
    const label = LABELS[config.key] ?? config.key;
    const isBool = typeof config.defaultValue === "boolean";
    const value = values[config.key];

    if (isBool) {
      return (
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <Switch
              id={config.key}
              checked={Boolean(value)}
              onCheckedChange={(checked) => handleChange(config.key, checked)}
            />
            <Label htmlFor={config.key} className="cursor-pointer">
              {label}
            </Label>
          </div>
          {errors[config.key] && (
            <p className="text-xs text-destructive">{errors[config.key]}</p>
          )}
        </div>
      );
    }

    if (config.key === "listing_fee_cents" || config.key === "featured_listing_fee_cents") {
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Input
              id={config.key}
              type="number"
              min={0}
              step={1}
              className="sm:w-48"
              value={value as number}
              onChange={(e) =>
                handleChange(
                  config.key,
                  e.target.value === "" ? "" : Number(e.target.value)
                )
              }
            />
            <span className="text-sm text-celis-ink-secondary">
              = {formatCurrency(Number(value) || 0)}
            </span>
          </div>
          {errors[config.key] && (
            <p className="text-xs text-destructive">{errors[config.key]}</p>
          )}
        </div>
      );
    }

    if (config.key === "commission_bps") {
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Input
              id={config.key}
              type="number"
              min={0}
              max={MAX_COMMISSION_BPS}
              step={1}
              className="sm:w-48"
              value={value as number}
              onChange={(e) =>
                handleChange(
                  config.key,
                  e.target.value === "" ? "" : Number(e.target.value)
                )
              }
            />
            <span className="text-sm text-celis-ink-secondary">
              = {bpsToPercent(Number(value) || 0)}
            </span>
          </div>
          {errors[config.key] && (
            <p className="text-xs text-destructive">{errors[config.key]}</p>
          )}
        </div>
      );
    }

    if (config.key === "platform_monetization_model") {
      return (
        <div className="space-y-2">
          <Select
            value={String(value)}
            onValueChange={(v) =>
              handleChange(config.key, v as "fixed_only" | "commission_only" | "hybrid")
            }
          >
            <SelectTrigger className="sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fixed_only">Fixed fee only</SelectItem>
              <SelectItem value="commission_only">Commission only</SelectItem>
              <SelectItem value="hybrid">Hybrid</SelectItem>
            </SelectContent>
          </Select>
          {errors[config.key] && (
            <p className="text-xs text-destructive">{errors[config.key]}</p>
          )}
        </div>
      );
    }

    return (
      <Input
        id={config.key}
        type="number"
        className="sm:w-48"
        value={(value as string | number) ?? ""}
        onChange={(e) =>
          handleChange(
            config.key,
            e.target.value === "" ? "" : Number(e.target.value)
          )
        }
      />
    );
  };

  const renderEffectiveDateInputs = (config: ConfigItem) => {
    const dates = effectiveDates[config.key] ?? { from: "", until: "" };
    return (
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
        <Input
          type="datetime-local"
          className="text-xs sm:w-48"
          aria-label="Effective from"
          value={dates.from}
          onChange={(e) =>
            setEffectiveDates((prev) => ({
              ...prev,
              [config.key]: { ...dates, from: e.target.value },
            }))
          }
        />
        <Input
          type="datetime-local"
          className="text-xs sm:w-48"
          aria-label="Effective until"
          value={dates.until}
          onChange={(e) =>
            setEffectiveDates((prev) => ({
              ...prev,
              [config.key]: { ...dates, until: e.target.value },
            }))
          }
        />
      </div>
    );
  };

  const confirmItem = confirm.open ? configMap.get(confirm.key) : undefined;
  const confirmPreviousValue = confirmItem?.value;
  const confirmDisplayPrevious =
    confirm.key === "listing_fee_cents" || confirm.key === "featured_listing_fee_cents"
      ? formatCurrency(Number(confirmPreviousValue) || 0)
      : confirm.key === "commission_bps"
      ? bpsToPercent(Number(confirmPreviousValue) || 0)
      : String(confirmPreviousValue);
  const confirmDisplayNew =
    confirm.key === "listing_fee_cents" || confirm.key === "featured_listing_fee_cents"
      ? formatCurrency(Number(confirm.value) || 0)
      : confirm.key === "commission_bps"
      ? bpsToPercent(Number(confirm.value) || 0)
      : String(confirm.value);

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Platform configuration" />

      <Tabs value={activeTab} onValueChange={changeTab}>
        <div className="overflow-x-auto pb-1">
          <TabsList className="w-max min-w-full justify-start">
            <TabsTrigger value="fees">Fees</TabsTrigger>
            <TabsTrigger value="waafi">WaafiPay gateway</TabsTrigger>
            <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
            <TabsTrigger value="features">Features & payments</TabsTrigger>
            <TabsTrigger value="pricing">Listing pricing tiers</TabsTrigger>
            <TabsTrigger value="audit">Audit log</TabsTrigger>
          </TabsList>
        </div>

        {sectionLoading && activeTab !== "waafi" && (
          <div className="mt-4 space-y-3" aria-label="Loading settings">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        )}
        {sectionError && (
          <Card className="mt-4 border-destructive/40 bg-celis-surface-base">
            <CardContent className="flex items-center justify-between gap-4 py-5">
              <p className="text-sm text-destructive">{sectionError}</p>
              <Button variant="outline" size="sm" onClick={() => loadActiveSection(activeTab)}>
                Retry
              </Button>
            </CardContent>
          </Card>
        )}

      <TabsContent value="fees" className="mt-4">
      {!sectionLoading && !sectionError && (
      <Card className="border-celis-border bg-celis-surface-base">
        <CardHeader>
          <CardTitle className="text-lg">Fees</CardTitle>
          <p className="text-xs text-celis-ink-secondary">
            Financial settings require confirmation and are recorded in the audit log.
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          {feeConfigs.map((config) => (
            <div
              key={config.key}
              className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="space-y-1">
                <Label htmlFor={config.key}>{LABELS[config.key] ?? config.key}</Label>
                <p className="max-w-md text-xs text-celis-ink-secondary">
                  {HELPERS[config.key]}
                </p>
                {config.updatedAt && (
                  <p className="text-xs text-celis-ink-tertiary">
                    Last updated {formatRelativeDate(config.updatedAt)}
                    {config.effectiveFrom || config.effectiveUntil
                      ? ` · effective ${
                          config.effectiveFrom
                            ? formatDate(config.effectiveFrom)
                            : "now"
                        } – ${
                          config.effectiveUntil
                            ? formatDate(config.effectiveUntil)
                            : "ongoing"
                        }`
                      : ""}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2 sm:items-end">
                <div className="flex items-center gap-2">
                  {renderInput(config)}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => confirmSave(config.key)}
                    disabled={
                      loading ||
                      valuesEqual(values[config.key], config.value) ||
                      Boolean(errors[config.key])
                    }
                  >
                    Save
                  </Button>
                </div>
                {renderEffectiveDateInputs(config)}
              </div>
            </div>
          ))}
          <div className="flex items-center gap-3 border-t border-celis-border pt-5">
            <Button onClick={() => setConfirmFeesOpen(true)} disabled={loading}>
              {loading ? "Saving..." : "Save fees"}
            </Button>
            {saved && <span className="text-sm text-celis-success">Saved.</span>}
          </div>
        </CardContent>
      </Card>
      )}
      </TabsContent>

      <TabsContent value="waafi" className="mt-4">
      <WaafiGatewaySettings />
      </TabsContent>

      <TabsContent value="whatsapp" className="mt-4"><OtpMessageSettings /></TabsContent>

      <TabsContent value="features" className="mt-4">
      {!sectionLoading && !sectionError && (
      <Card className="border-celis-border bg-celis-surface-base">
        <CardHeader>
          <CardTitle className="text-lg">Features and payment methods</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {featureConfigs.map((config) => (
            <div
              key={config.key}
              className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="space-y-1">
                <Label htmlFor={config.key}>{LABELS[config.key] ?? config.key}</Label>
                <p className="max-w-md text-xs text-celis-ink-secondary">
                  {HELPERS[config.key]}
                </p>
                {config.updatedAt && (
                  <p className="text-xs text-celis-ink-tertiary">
                    Last updated {formatRelativeDate(config.updatedAt)}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2 sm:items-end">
                <div className="flex items-center gap-2">
                  {renderInput(config)}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => confirmSave(config.key)}
                    disabled={
                      loading ||
                      valuesEqual(values[config.key], config.value) ||
                      Boolean(errors[config.key])
                    }
                  >
                    Save
                  </Button>
                </div>
                {renderEffectiveDateInputs(config)}
              </div>
            </div>
          ))}

          <div className="flex items-center gap-3 pt-4">
            <Button onClick={handleSaveAll} disabled={loading}>
              {loading ? "Saving..." : "Save all changes"}
            </Button>
            {saved && (
              <span className="text-sm text-celis-success">Saved.</span>
            )}
          </div>
        </CardContent>
      </Card>
      )}
      </TabsContent>

      <TabsContent value="pricing" className="mt-4 space-y-6">
      {!sectionLoading && !sectionError && (
      <>
      <Card className="border-celis-border bg-celis-surface-base">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Listing pricing tiers</CardTitle>
            <Button variant="outline" size="sm" asChild><Link href="/admin/discount-packages">Discount packages</Link></Button>
            <Button variant="outline" size="sm" onClick={resetTiers}>
              Reset to defaults
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-celis-border text-left text-celis-ink-secondary">
                  <th className="pb-2 font-medium">Label</th>
                  <th className="pb-2 font-medium">Min price ($)</th>
                  <th className="pb-2 font-medium">Max price ($)</th>
                  <th className="pb-2 font-medium">Fee ($)</th>
                  <th className="pb-2 font-medium">Expiry days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-celis-border">
                {tiersConfig.tiers.map((tier, idx) => (
                  <tr key={idx}>
                    <td className="py-2 pr-3">
                      <Input
                        value={tier.label}
                        onChange={(e) =>
                          updateTier(idx, { label: e.target.value })
                        }
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        type="number"
                        min={0}
                        step={0.01}
                        value={centsToDollars(tier.minCents)}
                        onChange={(e) => {
                          const cents = dollarsToCents(e.target.value);
                          if (cents !== null) {
                            updateTier(idx, { minCents: cents });
                          }
                        }}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        type="number"
                        min={0}
                        step={0.01}
                        placeholder="No max"
                        value={centsToDollars(tier.maxCents)}
                        onChange={(e) => {
                          const cents = dollarsToCents(e.target.value);
                          updateTier(idx, {
                            maxCents: cents,
                          });
                        }}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        type="number"
                        min={0}
                        step={0.01}
                        value={centsToDollars(tier.feeCents)}
                        onChange={(e) => {
                          const cents = dollarsToCents(e.target.value);
                          if (cents !== null) {
                            updateTier(idx, { feeCents: cents });
                          }
                        }}
                      />
                    </td>
                    <td className="py-2">
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        value={tier.expiryDays}
                        onChange={(e) =>
                          updateTier(idx, {
                            expiryDays: Math.round(Number(e.target.value)) || 1,
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {errors.listing_tiers && (
            <p className="text-sm text-destructive">{errors.listing_tiers}</p>
          )}

          <div className="flex items-center gap-3">
            <Button onClick={handleSaveTiers} disabled={loading}>
              {loading ? "Saving..." : "Save pricing"}
            </Button>
            {saved && (
              <span className="text-sm text-celis-success">Saved.</span>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="border-celis-border bg-celis-surface-base">
        <CardHeader>
          <CardTitle className="text-lg">Listing expiry sweep</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-celis-ink-secondary">
            Manually mark active listings whose expiry date has passed as{" "}
            <code>expired</code>. Run this periodically or set up a cron job.
          </p>
          <div className="flex items-center gap-3">
            <Button onClick={handleSweep} disabled={sweepLoading}>
              {sweepLoading ? "Running..." : "Run expiry sweep"}
            </Button>
            {sweepResult && (
              <span className="text-sm text-celis-ink-secondary">
                {sweepResult.expiredCount} listing
                {sweepResult.expiredCount === 1 ? "" : "s"} expired.
              </span>
            )}
          </div>
        </CardContent>
      </Card>
      </>
      )}
      </TabsContent>

      <TabsContent value="audit" className="mt-4">
      {!sectionLoading && !sectionError && (
      <Card className="border-celis-border bg-celis-surface-base">
        <CardHeader>
          <CardTitle className="text-lg">Audit log</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-celis-border">
            {configs
              .filter((c) => c.description)
              .map((c) => (
                <div key={c.key} className="py-3 text-sm">
                  <p className="font-medium text-celis-ink">
                    {LABELS[c.key] ?? c.key}
                  </p>
                  <p className="text-xs text-celis-ink-secondary">
                    {c.description}
                  </p>
                </div>
              ))}
            {configs.every((c) => !c.description) && (
              <p className="py-4 text-sm text-celis-ink-secondary">
                No config changes recorded yet.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
      )}
      </TabsContent>
      </Tabs>

      <Dialog open={confirmFeesOpen} onOpenChange={setConfirmFeesOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm fee changes</DialogTitle>
            <DialogDescription>
              Save all values currently shown in the Fees tab. These financial changes are recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmFeesOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button onClick={handleSaveAll} disabled={loading}>
              {loading ? "Saving..." : "Confirm & save fees"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm.open} onOpenChange={(open) => setConfirm((c) => ({ ...c, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm financial setting change</DialogTitle>
            <DialogDescription>
              You are changing <strong>{LABELS[confirm.key] ?? confirm.key}</strong>.
              This will be recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2 text-sm">
            <div className="flex justify-between">
              <span className="text-celis-ink-secondary">Previous value</span>
              <span className="font-medium">{confirmDisplayPrevious}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-celis-ink-secondary">New value</span>
              <span className="font-medium">{confirmDisplayNew}</span>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirm((c) => ({ ...c, open: false }))}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button
              onClick={() => doSave(confirm.key, confirm.value, confirm.from, confirm.until)}
              disabled={loading}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}


