import * as React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getSupabase } from "@/lib/supabaseClient";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AdminLeadRow } from "@/features/admin/types";

type StatusFilter = "__all" | "lead" | "pending";

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString("es-AR", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function statusLabel(status: string): string {
  if (status === "lead") return "lead";
  if (status === "pending") return "pending";
  return status;
}

export default function LeadsPage() {
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("__all");

  const { data: rows = [], isLoading, isError, error } = useQuery({
    queryKey: ["admin", "leads"],
    refetchInterval: 15_000,
    queryFn: async () => {
      const sb = getSupabase();
      const { data, error: qErr } = await sb
        .from("purchase_verifications")
        .select("id, buyer_email, artwork_id, status, created_at, artworks(id, title)")
        .is("consumed_at", null)
        .order("created_at", { ascending: false });
      if (qErr) throw new Error(qErr.message);

      return (data ?? []).map((raw) => {
        const row = raw as {
          id: string;
          buyer_email: string | null;
          artwork_id: number;
          status: string;
          created_at: string;
          artworks:
            | { id: number; title: string | null }
            | { id: number; title: string | null }[]
            | null;
        };
        const artwork = Array.isArray(row.artworks) ? row.artworks[0] ?? null : row.artworks;
        return {
          id: row.id,
          buyer_email: row.buyer_email,
          artwork_id: row.artwork_id,
          status: row.status,
          created_at: row.created_at,
          artwork_title: artwork?.title?.trim() || `Obra #${row.artwork_id}`,
        } satisfies AdminLeadRow;
      });
    },
  });

  const filtered = React.useMemo(() => {
    if (statusFilter === "__all") return rows;
    return rows.filter((r) => r.status === statusFilter);
  }, [rows, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
          <p className="text-sm text-muted-foreground">
            Emails capturados en Acquire sin completar la compra (sin consumir).
          </p>
        </div>
        <div className="grid gap-1.5 sm:w-56">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="leads-status-filter">
            Estado
          </label>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
            <SelectTrigger id="leads-status-filter">
              <SelectValue placeholder="Filtrar" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">Todos</SelectItem>
              <SelectItem value="lead">Solo lead</SelectItem>
              <SelectItem value="pending">Solo pending</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Cargando leads…</p>
      ) : isError ? (
        <p className="text-sm text-destructive">
          No se pudieron cargar los leads
          {error instanceof Error ? `: ${error.message}` : ""}
        </p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {rows.length === 0 ? "No hay leads todavía." : "No hay leads con este filtro."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Obra</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Creado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.buyer_email || "—"}</TableCell>
                  <TableCell>
                    <Link
                      to={`/obra/${row.artwork_id}`}
                      className="text-foreground underline-offset-4 hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {row.artwork_title}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-xs">{statusLabel(row.status)}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {formatWhen(row.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
