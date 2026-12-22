// Excel em português salva com ";" e, às vezes, em Windows-1252. Aqui os dois casos funcionam.
export function decodificar(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

export function separar(texto) {
  texto = texto.replace(/^\uFEFF/, "");
  const primeira = texto.split(/\r?\n/).find(l => l.trim()) || "";
  const sep = [";", ",", "\t"].sort((a, b) => primeira.split(b).length - primeira.split(a).length)[0];
  const linhas = [];
  let campo = "", campos = [], aspas = false, numero = 1, inicio = 1;
  const fechar = () => { campos.push(campo); if (campos.some(c => c.trim())) linhas.push({ linha: inicio, campos }); campo = ""; campos = []; };
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i += 1; }
      else if (c === '"') aspas = false;
      else { campo += c; if (c === "\n") numero += 1; }
    } else if (c === '"' && !campo.trim()) { aspas = true; campo = ""; }
    else if (c === sep) { campos.push(campo); campo = ""; }
    else if (c === "\n") { fechar(); numero += 1; inicio = numero; }
    else if (c !== "\r") campo += c;
  }
  if (aspas) throw new Error(`Há aspas abertas e não fechadas a partir da linha ${inicio}.`);
  fechar();
  return linhas;
}

const COLUNAS = { nome: ["nome", "nome completo"], email: ["email", "e-mail"], turma: ["turma", "revenda"], perfil: ["perfil"] };
export function lerAlunos(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error("Este arquivo é do Excel. No Excel, use Salvar como e escolha CSV UTF-8.");
  const linhas = separar(decodificar(bytes));
  if (!linhas.length) throw new Error("O arquivo está vazio.");
  const cabecalho = linhas[0].campos.map(c => c.trim().toLowerCase());
  const posicao = {}, faltam = [];
  for (const [nome, opcoes] of Object.entries(COLUNAS)) {
    posicao[nome] = cabecalho.findIndex(c => opcoes.includes(c));
    if (posicao[nome] < 0) faltam.push(nome);
  }
  if (faltam.length) throw new Error(`Faltam colunas na primeira linha do arquivo: ${faltam.join(", ")}.`);
  const alunos = linhas.slice(1).map(({ linha, campos }) => {
    const a = { linha };
    for (const nome of Object.keys(COLUNAS)) a[nome] = (campos[posicao[nome]] || "").trim();
    return a;
  });
  if (!alunos.length) throw new Error("O arquivo só tem o cabeçalho.");
  if (alunos.length > 500) throw new Error(`O arquivo tem ${alunos.length} pessoas. O limite é 500 por envio.`);
  return alunos;
}

// Aspas em tudo; apóstrofo na frente do que o Excel executaria como fórmula.
export const gerarCsv = linhas => "\uFEFF" + linhas.map(l => l.map(v => {
  const t = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(t) ? "'" + t : t).replaceAll('"', '""')}"`;
}).join(";")).join("\r\n") + "\r\n";
