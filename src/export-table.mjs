import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";

// 01-12-2026: aquí había una clave service_role escrita a mano, publicada en el
// repositorio desde febrero. Ahora se lee del .env y el script se niega a correr
// sin ella. La clave vieja hay que darla por quemada (rotarla en Supabase).
const URL_SUPABASE = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const CLAVE_SUPABASE = process.env.SUPABASE_SECRET_KEY;
if (!URL_SUPABASE || !CLAVE_SUPABASE) {
  console.error('Falta SUPABASE_URL / SUPABASE_SECRET_KEY en el .env');
  process.exit(1);
}
const supabase = createClient(URL_SUPABASE, CLAVE_SUPABASE);

async function fetchAllRows(tableName, pageSize = 1000) {
  let all = [];
  let from = 0;

  while (true) {
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from(tableName)
      .select("*")
      .range(from, to);

    if (error) throw error;

    all = all.concat(data || []);

    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

async function main() {
  const table = process.argv[2]; // tabla por argumento
  if (!table) {
    console.error("Uso: node export-table.mjs <nombre_tabla>");
    process.exit(1);
  }

  const rows = await fetchAllRows(table);
  fs.writeFileSync(`${table}.json`, JSON.stringify(rows, null, 2));
  console.log(`OK: ${rows.length} filas guardadas en ${table}.json`);
}

main().catch((e) => {
  console.error("Error:", e);
  process.exit(1);
});
