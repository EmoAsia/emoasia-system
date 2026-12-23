import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InfoTip } from "@/components/info-tip";
import { citiesData } from "@/lib/data/cities";
import { sql } from "@/lib/data/sql";
import { REGION_LABEL } from "@/lib/domain/catalog";
import { cn } from "@/lib/utils";
import { CityDialog } from "../catalog/catalog-client";

/** Thành phố dùng chung: nơi nghỉ đêm trong báo giá, địa điểm của khách sạn / tàu và NCC */
export async function CityList() {
  const [cities, counts] = await Promise.all([
    citiesData(),
    sql().then((s) => s.query<{ id: string; n: number }>("SELECT city_id AS id, count(*)::int AS n FROM app.supplier WHERE city_id IS NOT NULL AND status <> 'INACTIVE' GROUP BY 1")),
  ]);
  const n = new Map(counts.map((x) => [x.id, Number(x.n)]));
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>Thành phố ({cities.length})<InfoTip>Dùng chung cho nơi nghỉ đêm trong báo giá, khách sạn, tàu và nhà cung cấp.</InfoTip></CardTitle>
        <CityDialog />
      </CardHeader>
      <CardContent className="max-h-[28rem] overflow-auto px-0">
        <Table className="min-w-[40rem]">
          <TableHeader><TableRow><TableHead className="pl-6">Thành phố</TableHead><TableHead>Vùng</TableHead><TableHead>Cách viết khác</TableHead><TableHead className="text-right">NCC</TableHead><TableHead className="w-12 pr-6" /></TableRow></TableHeader>
          <TableBody>
            {cities.map((c) => (
              <TableRow key={c.id} className={cn(!c.active && "opacity-50")}>
                <TableCell className="pl-6"><div className="font-medium">{c.nameEn}</div><div className="text-xs text-muted-foreground">{c.nameVi}</div></TableCell>
                <TableCell>{c.region ? REGION_LABEL[c.region] : "—"}</TableCell>
                <TableCell className="max-w-80 truncate text-sm text-muted-foreground" title={c.aliases.join(", ")}>{c.aliases.join(", ") || "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{n.get(c.id) ?? 0}</TableCell>
                <TableCell className="pr-6"><CityDialog c={c} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
