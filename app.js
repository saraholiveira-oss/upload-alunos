import { SUPABASE_URL, SUPABASE_CHAVE_PUBLICAVEL, WEBHOOK } from "./config.js";
import { lerAlunos, gerarCsv } from "./csv.js";

const $ = id => document.getElementById(id);
const TELAS = ["tela-login", "tela-arquivo", "tela-lista"];
const LOTE = 5;
const TEXTOS = {
  pronto: ["Pronto para enviar", ""], enviando: ["Enviando…", ""], matriculado: ["Matriculado", "ok"], ja_tinha: ["Já tinha acesso", "ok"],
  simulado: ["Simulado", "ok"], erro: ["Erro", "erro"], incerto: ["Conferir na Engaged", "incerto"],
};
let token = "";      // fica só na memória: ao recarregar a página, entra de novo
let alunos = [];
let enviando = false;

function mostrar(tela) {
  for (const t of TELAS) $(t).hidden = t !== tela;
  $("sair").hidden = tela === "tela-login";
}
function avisar(texto = "") { $("aviso").textContent = texto; $("aviso").hidden = !texto; }
class SemLogin extends Error {}

async function entrar(email, senha) {
  let r;
  try {
    r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { apikey: SUPABASE_CHAVE_PUBLICAVEL, "content-type": "application/json" }, body: JSON.stringify({ email, password: senha }),
    });
  } catch { throw new Error("Sem conexão com o login. Confira a internet e tente de novo."); }
  if (r.status === 429) throw new Error("Muitas tentativas seguidas. Espere alguns minutos.");
  if (r.status === 400) throw new Error("E-mail ou senha incorretos.");
  if (!r.ok) throw new Error("O login não respondeu como esperado. Avise quem administra a página.");
  token = (await r.json()).access_token;
}

async function chamar(acao, lista) {
  let r, corpo;
  try {
    r = await fetch(WEBHOOK, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ acao, alunos: lista }), signal: AbortSignal.timeout(95000) });
    corpo = await r.json();
  } catch { throw new Error("A automação não respondeu. Confira a internet e se o fluxo está ativo no n8n."); }
  if (r.status === 401) throw new SemLogin(corpo.erro);
  if (!r.ok) throw new Error(corpo.erro || "A automação devolveu um erro.");
  return corpo;
}
function expulsar(e) { token = ""; mostrar("tela-login"); avisar(e.message || "Entre de novo."); }

function desenhar() {
  $("linhas").replaceChildren(...alunos.map(a => {
    const tr = document.createElement("tr");
    for (const v of [a.linha, a.nome, a.email, a.turma, a.perfil]) tr.insertCell().textContent = v;
    const [rotulo, classe] = TEXTOS[a.situacao];
    const td = tr.insertCell(), b = document.createElement("span");
    b.className = classe; b.textContent = rotulo; td.append(b);
    if (a.detalhe) td.append(document.createElement("br"), a.detalhe);
    return tr;
  }));
}
const contar = s => alunos.filter(a => a.situacao === s).length;
const pessoas = n => `${n} ${n === 1 ? "pessoa" : "pessoas"}`;

async function abrir(arquivo) {
  if (!arquivo || enviando) return;
  avisar();
  $("soltar").querySelector("span").textContent = "Conferindo o arquivo…";
  try {
    if (arquivo.size > 1e6) throw new Error("O arquivo passa de 1 MB. Confira se é o CSV certo.");
    const lidos = lerAlunos(new Uint8Array(await arquivo.arrayBuffer()));
    const r = await chamar("conferir", lidos);
    alunos = r.alunos.map((a, i) => ({ ...lidos[i], nome: a.nome, email: a.email, turma: a.turma, situacao: a.erro ? "erro" : "pronto", detalhe: a.erro }));
    const prontos = contar("pronto"), erros = contar("erro");
    $("titulo-lista").textContent = "Revise a lista";
    $("faixa-simulacao").hidden = !r.simulacao;
    $("resumo").textContent = `${pessoas(prontos)} para enviar.` + (erros ? ` ${erros} com erro: essas linhas ficam de fora.` : "");
    $("enviar").hidden = !prontos; $("enviar").disabled = false;
    $("enviar").textContent = r.simulacao ? `Simular ${pessoas(prontos)}` : `Matricular ${pessoas(prontos)}`;
    $("relatorio").hidden = true; $("progresso").hidden = true;
    $("turmas").textContent = r.turmas.join(", ");
    desenhar(); mostrar("tela-lista"); $("titulo-lista").focus();
  } catch (e) { e instanceof SemLogin ? expulsar(e) : avisar(e.message); }
  finally { $("soltar").querySelector("span").textContent = "ou arraste para cá"; $("arquivo").value = ""; }
}

async function enviar() {
  const fila = alunos.filter(a => a.situacao === "pronto");
  enviando = true; avisar();
  for (const b of ["enviar", "outro", "sair"]) $(b).disabled = true;
  $("titulo-lista").textContent = "Enviando";
  $("progresso").hidden = false; $("progresso").max = fila.length; $("progresso").value = 0;
  let parada = null;
  for (let i = 0; i < fila.length; i += LOTE) {
    const lote = fila.slice(i, i + LOTE);
    for (const a of lote) a.situacao = "enviando";
    $("resumo").textContent = `${i} de ${fila.length}. Não feche esta página.`;
    desenhar();
    try {
      const r = await chamar("matricular", lote.map(({ linha, nome, email, turma, perfil }) => ({ linha, nome, email, turma, perfil })));
      for (const a of lote) {
        const res = r.alunos.find(x => x.linha === a.linha);
        a.situacao = res && TEXTOS[res.situacao] ? res.situacao : "incerto";
        a.detalhe = res ? res.detalhe : "Sem resultado para esta linha.";
      }
    } catch (e) {
      // Login negado acontece antes de qualquer gravação; nos outros casos não há como saber.
      for (const a of lote) { a.situacao = e instanceof SemLogin ? "pronto" : "incerto"; a.detalhe = e instanceof SemLogin ? "Não enviado" : "Sem confirmação. Confira na Engaged antes de reenviar."; }
      parada = e;
    }
    $("progresso").value = Math.min(i + LOTE, fila.length);
    if (parada) break;
  }
  enviando = false;
  for (const b of ["outro", "sair"]) $(b).disabled = false;
  $("enviar").hidden = true; $("relatorio").hidden = false;
  $("titulo-lista").textContent = parada ? "Envio interrompido" : "Envio concluído";
  const partes = [["matriculado", "com acesso concedido"], ["simulado", "simuladas"], ["ja_tinha", "já tinham acesso"], ["erro", "com erro"], ["incerto", "para conferir na Engaged"], ["pronto", "não enviadas"]];
  $("resumo").textContent = "Pessoas: " + partes.filter(([s]) => contar(s)).map(([s, t]) => `${contar(s)} ${t}`).join(", ") + ".";
  if (parada) avisar(parada.message + (contar("pronto") ? " Baixe o relatório para ver quem ficou de fora." : ""));
  desenhar(); $("titulo-lista").focus();
}

function baixar(nome, linhas) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([gerarCsv(linhas)], { type: "text/csv;charset=utf-8" }));
  a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$("form-login").addEventListener("submit", async ev => {
  ev.preventDefault(); avisar();
  const botao = ev.submitter || ev.target.querySelector("button");
  botao.disabled = true;
  try { await entrar($("email").value.trim(), $("senha").value); $("senha").value = ""; mostrar("tela-arquivo"); }
  catch (e) { avisar(e.message); }
  finally { botao.disabled = false; }
});
$("arquivo").addEventListener("change", ev => abrir(ev.target.files[0]));
for (const t of ["dragover", "dragleave", "drop"]) $("soltar").addEventListener(t, ev => {
  ev.preventDefault(); $("soltar").classList.toggle("sobre", t === "dragover");
  if (t === "drop") abrir(ev.dataTransfer.files[0]);
});
$("enviar").addEventListener("click", enviar);
$("outro").addEventListener("click", () => { avisar(); alunos = []; mostrar("tela-arquivo"); });
$("sair").addEventListener("click", () => location.reload());
$("modelo").addEventListener("click", () => baixar("modelo-alunos.csv", [["nome", "email", "turma", "perfil"], ["Maria Exemplo", "maria@exemplo.com.br", "NOME DA REVENDA", "motorista"], ["João Exemplo", "joao@exemplo.com.br", "NOME DA REVENDA", "motorista|cursos"]]));
$("relatorio").addEventListener("click", () => baixar("relatorio-matriculas.csv", [["linha", "nome", "email", "turma", "perfil", "situacao", "detalhe"], ...alunos.map(a => [a.linha, a.nome, a.email, a.turma, a.perfil, TEXTOS[a.situacao][0], a.detalhe])]));
addEventListener("beforeunload", ev => { if (enviando) ev.preventDefault(); });

const papel = c => { try { return JSON.parse(atob(c.split(".")[1])).role; } catch { return ""; } };
if (SUPABASE_CHAVE_PUBLICAVEL.startsWith("sb_secret_") || papel(SUPABASE_CHAVE_PUBLICAVEL) === "service_role") avisar("Página bloqueada: há uma chave secreta no config.js. Revogue essa chave no Supabase e use a publicável.");
else if (SUPABASE_CHAVE_PUBLICAVEL === "COLE_AQUI") avisar("Configuração pendente: falta a chave publicável do Supabase no config.js.");
else mostrar("tela-login");
