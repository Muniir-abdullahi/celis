import { SettlementReport } from "~/components/admin/settlement-report";
import { getSettlementReport } from "~/server/marketing-settlement-queries.server";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const first = (key: string) => Array.isArray(raw[key]) ? raw[key][0] : raw[key];
  return <SettlementReport data={await getSettlementReport({ page: first("page"), code: first("code"), month: first("month"), status: first("status") })} />;
}
