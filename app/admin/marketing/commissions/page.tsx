import { CommissionReport } from "~/components/admin/commission-report";
import { getCommissionReport } from "~/server/marketing-commission-queries.server";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const first = (key: string) => (Array.isArray(params[key]) ? params[key][0] : params[key]) || undefined;
  return <CommissionReport data={await getCommissionReport({ page: first("page"), code: first("code"), from: first("from"), to: first("to") })} />;
}
