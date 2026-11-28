import { getMarketingAdminData } from "~/server/marketing-admin.server";
import { MarketingContent } from "./marketing-content";

export default async function MarketingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const first = (key: string) => Array.isArray(raw[key]) ? raw[key][0] : raw[key];
  const data = await getMarketingAdminData({ page: first("page"), q: first("q"), status: first("status"), customersPage: first("customersPage"), customerQuery: first("customerQuery") });
  return <MarketingContent data={data} />;
}
