import { deflateRawSync } from "node:zlib";

const table = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function zip(entries) {
  const local = [],
    central = [],
    seen = new Set();
  // A Discloud pode preservar arquivos mais recentes ao extrair um commit.
  // A data fixa de 1980 fazia um pacote novo manter os arquivos da versão antiga.
  const modified = new Date();
  const year = modified.getUTCFullYear();
  if (year < 1980 || year > 2107)
    throw new Error("Relógio inválido para gerar o pacote ZIP.");
  const dosTime =
    (modified.getUTCHours() << 11) |
    (modified.getUTCMinutes() << 5) |
    Math.floor(modified.getUTCSeconds() / 2);
  const dosDate =
    ((year - 1980) << 9) |
    ((modified.getUTCMonth() + 1) << 5) |
    modified.getUTCDate();
  let offset = 0,
    size = 0;
  if (entries.length > 20000)
    throw new Error("Pacote excede o limite de arquivos.");
  for (const [path, bytes] of entries) {
    if (
      !path ||
      path.length > 500 ||
      path.includes("\\") ||
      path.includes(":") ||
      path.split("/").some((part) => !part || part === "." || part === "..") ||
      seen.has(path.toLowerCase())
    )
      throw new Error("Caminho inválido no ZIP.");
    seen.add(path.toLowerCase());
    size += bytes.length;
    if (size > 200 * 1024 * 1024)
      throw new Error("Pacote excede o limite de tamanho.");
    const name = Buffer.from(path),
      compressed = deflateRawSync(bytes),
      crc = crc32(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x800, 8);
    record.writeUInt16LE(8, 10);
    record.writeUInt16LE(dosTime, 12);
    record.writeUInt16LE(dosDate, 14);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(compressed.length, 20);
    record.writeUInt32LE(bytes.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42);
    local.push(header, name, compressed);
    central.push(record, name);
    offset += header.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  const result = Buffer.concat([...local, directory, end]);
  if (result.length > 50 * 1024 * 1024) throw new Error("ZIP excede 50 MB.");
  return result;
}

let lastSent = 0;
export function retimeZip(input, now = Date.now()) {
  const bytes = Buffer.from(input);
  const end = bytes.length - 22;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50)
    throw new Error("ZIP de atualização inválido.");
  const count = bytes.readUInt16LE(end + 10);
  const start = bytes.readUInt32LE(end + 16);
  if (!count || count > 20000 || start >= end)
    throw new Error("ZIP de atualização inválido.");
  const records = [];
  let cursor = start;
  let latest = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50)
      throw new Error("Diretório ZIP inválido.");
    const local = bytes.readUInt32LE(cursor + 42);
    if (local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50)
      throw new Error("Arquivo ZIP inválido.");
    const date = bytes.readUInt16LE(cursor + 14),
      time = bytes.readUInt16LE(cursor + 12);
    latest = Math.max(
      latest,
      Date.UTC(
        1980 + (date >> 9),
        ((date >> 5) & 15) - 1,
        date & 31,
        time >> 11,
        (time >> 5) & 63,
        (time & 31) * 2,
      ),
    );
    records.push([local, cursor]);
    cursor +=
      46 +
      bytes.readUInt16LE(cursor + 28) +
      bytes.readUInt16LE(cursor + 30) +
      bytes.readUInt16LE(cursor + 32);
  }
  if (cursor !== end) throw new Error("Diretório ZIP inconsistente.");
  // Também renova pacotes anteriores: um rollback deve substituir arquivos mais novos.
  const modified = new Date(Math.max(now, latest + 2000, lastSent + 2000));
  const year = modified.getUTCFullYear();
  if (year < 1980 || year > 2107)
    throw new Error("Relógio inválido para publicação.");
  lastSent = modified.getTime();
  const time =
    (modified.getUTCHours() << 11) |
    (modified.getUTCMinutes() << 5) |
    Math.floor(modified.getUTCSeconds() / 2);
  const date =
    ((year - 1980) << 9) |
    ((modified.getUTCMonth() + 1) << 5) |
    modified.getUTCDate();
  for (const [local, central] of records) {
    bytes.writeUInt16LE(time, local + 10);
    bytes.writeUInt16LE(date, local + 12);
    bytes.writeUInt16LE(time, central + 12);
    bytes.writeUInt16LE(date, central + 14);
  }
  return bytes;
}
