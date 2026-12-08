/**
 * Teste de fumaca. Espera a API ja rodando (`npm start`).
 * Cria um campeonato proprio, exercita tudo e apaga no fim.
 */
const BASE = process.env.API || 'http://127.0.0.1:8080/varzea/api/v1';
const LOGIN = process.env.SEED_LOGIN || 'organizador@varzea.com';
const SENHA = process.env.SEED_SENHA || 'varzea2026';

let token = null;
let passou = 0;
let falhou = 0;

async function chamar(metodo, caminho, corpo, { auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (corpo !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  const resposta = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers,
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });

  const texto = await resposta.text();
  let dados = null;
  if (texto) {
    try {
      dados = JSON.parse(texto);
    } catch {
      dados = { message: texto };
    }
  }
  return { status: resposta.status, dados };
}

function conferir(rotulo, condicao, detalhe = '') {
  if (condicao) {
    passou += 1;
    console.log(`  ok    ${rotulo}`);
  } else {
    falhou += 1;
    console.log(`  FALHA ${rotulo}${detalhe ? ` -> ${detalhe}` : ''}`);
  }
}

function secao(titulo) {
  console.log(`\n${titulo}`);
}

async function main() {
  console.log(`testando ${BASE}`);

  // ---------------------------------------------------------------- sessao
  secao('sessao');
  {
    const r = await chamar('GET', '/health', undefined, { auth: false });
    conferir('/health responde 200', r.status === 200 && r.dados.ok === true);
  }
  {
    const r = await chamar('POST', '/rpc/login', { login: LOGIN, senha: SENHA }, { auth: false });
    conferir('login devolve token', r.status === 200 && !!r.dados.token, JSON.stringify(r.dados));
    token = r.dados.token;
  }

  // ------------------------------------------------------------ campeonato
  secao('campeonato');
  const nomeTeste = `TESTE ${Date.now()}`;
  let idCampeonato;
  {
    const r = await chamar('POST', '/campeonatos', { nome: nomeTeste });
    conferir('cria campeonato (201)', r.status === 201, JSON.stringify(r.dados));
    idCampeonato = r.dados.id_campeonato;
  }
  {
    const r = await chamar('POST', '/campeonatos', { nome: nomeTeste });
    conferir('nome repetido -> 409', r.status === 409, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('POST', '/campeonatos', { nome: 'Sem Sessao' }, { auth: false });
    conferir('escrita sem token -> 401', r.status === 401);
  }
  {
    const r = await chamar('GET', '/campeonatos', undefined, { auth: false });
    const meu = r.dados.find(c => c.id_campeonato === idCampeonato);
    conferir('leitura e publica (sem token)', r.status === 200 && !!meu);
    conferir('traz contagens zeradas', meu?.quantidade_equipes === 0 && meu?.quantidade_jogos === 0);
  }

  // ---------------------------------------------------------------- equipe
  secao('equipe e jogador');
  let idA;
  let idB;
  {
    const a = await chamar('POST', '/equipes', { id_campeonato: idCampeonato, nome: 'Time A' });
    const b = await chamar('POST', '/equipes', { id_campeonato: idCampeonato, nome: 'Time B' });
    conferir('cria duas equipes', a.status === 201 && b.status === 201);
    idA = a.dados.id_equipe;
    idB = b.dados.id_equipe;
  }
  {
    const r = await chamar('POST', '/equipes', { id_campeonato: idCampeonato, nome: 'time a' });
    conferir('equipe de nome repetido -> 409', r.status === 409);
  }

  // elenco: A tem DOIS goleiros de proposito — e o cenario do bug
  const jog = {};
  {
    const criar = (idEquipe, nome, numero, goleiro) =>
      chamar('POST', '/jogadores', { id_equipe: idEquipe, nome, numero, goleiro });

    const r = await Promise.all([
      criar(idA, 'Joaozinho', 10, false),
      criar(idA, 'Marcos Titular', 1, true),
      criar(idA, 'Reserva Nunca', 12, true),
      criar(idB, 'Pedrao', 9, false),
      criar(idB, 'Luiz', 1, true),
    ]);
    conferir('cria 5 jogadores', r.every(x => x.status === 201), JSON.stringify(r.map(x => x.status)));
    [jog.atacanteA, jog.goleiroA, jog.reservaA, jog.atacanteB, jog.goleiroB] = r.map(
      x => x.dados.id_jogador,
    );
  }
  {
    const r = await chamar('POST', '/jogadores', { id_equipe: idA, nome: 'Outro', numero: 10 });
    conferir('camisa repetida na equipe -> 409', r.status === 409);
  }
  {
    const r = await chamar('POST', '/jogadores', { id_equipe: idA, nome: 'X', numero: 200 });
    conferir('camisa 200 -> 400', r.status === 400);
  }
  {
    const r = await chamar('GET', `/jogadores?id_equipe=${idA}`, undefined, { auth: false });
    conferir('elenco de A tem 3', r.dados.length === 3);
    conferir('jogador vem com agregados zerados', r.dados[0].gols === 0 && r.dados[0].gols_sofridos === 0);
  }

  // --------------------------------------------------------------- partida
  secao('partida');
  let idPartida;
  {
    const r = await chamar('POST', '/partidas', {
      id_campeonato: idCampeonato,
      id_equipe_mandante: idA,
      id_equipe_visitante: idB,
      data: '07/12/2026',
      hora: '15:00',
      local: 'Campo do Bairro',
    });
    conferir('cria partida (201)', r.status === 201, JSON.stringify(r.dados));
    conferir('nasce agendada sem placar', r.dados?.status === 'agendado' && r.dados?.placar_mandante === null);
    idPartida = r.dados.id_partida;
  }
  {
    const r = await chamar('POST', '/partidas', {
      id_campeonato: idCampeonato,
      id_equipe_mandante: idA,
      id_equipe_visitante: idA,
      data: '07/12/2026',
      hora: '15:00',
    });
    conferir('mandante = visitante -> 400', r.status === 400);
  }
  {
    const r = await chamar('POST', '/partidas', {
      id_campeonato: idCampeonato,
      id_equipe_mandante: idA,
      id_equipe_visitante: idB,
      data: '31/02/2026',
      hora: '15:00',
    });
    conferir('31/02 -> 400', r.status === 400, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('GET', `/partidas/proxima?id_campeonato=${idCampeonato}`, undefined, {
      auth: false,
    });
    conferir('proxima partida e a agendada', r.dados?.id_partida === idPartida);
  }

  // ---------------------------------------------------------------- sumula
  secao('sumula');
  {
    const r = await chamar('PUT', `/partidas/${idPartida}/sumula`, {
      placar_mandante: 1,
      placar_visitante: 0,
      eventos: [{ id_jogador: jog.atacanteA, tipo: 'gol', quantidade: 5 }],
    });
    conferir('gols do jogador acima do placar -> 400', r.status === 400, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('PUT', `/partidas/${idPartida}/sumula`, {
      placar_mandante: 2,
      placar_visitante: 1,
      eventos: [{ id_jogador: 999999, tipo: 'gol', quantidade: 1 }],
    });
    conferir('jogador de fora do elenco -> 400', r.status === 400);
  }
  {
    const r = await chamar('PUT', `/partidas/${idPartida}/sumula`, {
      placar_mandante: 2,
      placar_visitante: 1,
      goleiros: [jog.atacanteA],
    });
    conferir('escalar quem nao e goleiro -> 400', r.status === 400, JSON.stringify(r.dados));
  }
  {
    // a sumula de verdade: A 2x1 B, so o goleiro TITULAR escalado
    const r = await chamar('PUT', `/partidas/${idPartida}/sumula`, {
      placar_mandante: 2,
      placar_visitante: 1,
      goleiros: [jog.goleiroA, jog.goleiroB],
      eventos: [
        { id_jogador: jog.atacanteA, tipo: 'gol', quantidade: 2 },
        { id_jogador: jog.atacanteB, tipo: 'gol', quantidade: 1 },
        { id_jogador: jog.atacanteA, tipo: 'amarelo', quantidade: 1 },
      ],
    });
    conferir('publica sumula (200)', r.status === 200, JSON.stringify(r.dados));
    conferir('partida fica finalizada 2x1', r.dados?.status === 'finalizado' && r.dados?.placar_mandante === 2);
  }
  {
    const r = await chamar('GET', `/classificacao?id_campeonato=${idCampeonato}`, undefined, {
      auth: false,
    });
    const [primeiro, segundo] = r.dados;
    conferir('A lidera com 3 pontos', primeiro?.nome === 'Time A' && primeiro?.pontos === 3);
    conferir('B com 0 pontos e saldo -1', segundo?.pontos === 0 && segundo?.saldo === -1);
    conferir('posicao calculada', primeiro?.posicao === 1 && segundo?.posicao === 2);
    conferir(
      'agregados sao number, nao string',
      typeof primeiro?.pontos === 'number' && typeof primeiro?.jogos === 'number',
      `pontos=${JSON.stringify(primeiro?.pontos)} jogos=${JSON.stringify(primeiro?.jogos)}`,
    );
  }
  {
    const r = await chamar('GET', `/jogadores?id_campeonato=${idCampeonato}`, undefined, {
      auth: false,
    });
    const porNome = Object.fromEntries(r.dados.map(j => [j.nome, j]));
    conferir('titular levou 1 gol (number, nao string)', porNome['Marcos Titular'].gols_sofridos === 1);
    conferir(
      'RESERVA levou 0 gols (bug do app corrigido)',
      porNome['Reserva Nunca'].gols_sofridos === 0,
      `veio ${JSON.stringify(porNome['Reserva Nunca'].gols_sofridos)}`,
    );
    conferir('reserva nao tem jogo no gol', porNome['Reserva Nunca'].jogos_no_gol === 0);
    conferir('artilheiro tem 2 gols', porNome.Joaozinho.gols === 2);
  }
  {
    const r = await chamar('GET', `/estatisticas/lideres?id_campeonato=${idCampeonato}`, undefined, {
      auth: false,
    });
    conferir(
      'melhor defesa e o TITULAR, nao o reserva',
      r.dados?.defesa?.nome === 'Marcos Titular',
      `veio ${r.dados?.defesa?.nome}`,
    );
    conferir('artilheiro no topo', r.dados?.artilheiros?.[0]?.nome === 'Joaozinho');
    conferir('disciplina aponta Time A', r.dados?.disciplina?.nome === 'Time A');
  }

  // ------------------------------------------------------- correcao
  secao('correcao de sumula (impossivel no app atual)');
  {
    const r = await chamar('PUT', `/partidas/${idPartida}/sumula`, {
      placar_mandante: 1,
      placar_visitante: 3,
      goleiros: [jog.goleiroA, jog.goleiroB],
      eventos: [
        { id_jogador: jog.atacanteA, tipo: 'gol', quantidade: 1 },
        { id_jogador: jog.atacanteB, tipo: 'gol', quantidade: 3 },
      ],
    });
    conferir('reenvia sumula 1x3 (200)', r.status === 200, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('GET', `/classificacao?id_campeonato=${idCampeonato}`, undefined, {
      auth: false,
    });
    conferir('classificacao virou: B lidera', r.dados[0]?.nome === 'Time B' && r.dados[0]?.pontos === 3);
    conferir('A caiu para 0', r.dados[1]?.pontos === 0);
    conferir('nao duplicou jogo', r.dados[0]?.jogos === 1 && r.dados[1]?.jogos === 1);
  }

  // -------------------------------------------------------- travas de exclusao
  secao('travas de exclusao');
  {
    const r = await chamar('DELETE', `/equipes/${idA}`);
    conferir('equipe com partida -> 409', r.status === 409, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('DELETE', `/jogadores/${jog.atacanteA}`);
    conferir('jogador com evento -> 409', r.status === 409, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('DELETE', `/jogadores/${jog.reservaA}`);
    conferir('jogador sem evento pode sair (204)', r.status === 204, JSON.stringify(r.dados));
  }

  // ---------------------------------------------------- despublicar
  secao('despublicar sumula');
  {
    const r = await chamar('DELETE', `/partidas/${idPartida}/sumula`);
    conferir('despublica (204)', r.status === 204, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('GET', `/partidas/${idPartida}`, undefined, { auth: false });
    conferir('volta a agendada sem placar', r.dados?.status === 'agendado' && r.dados?.placar_mandante === null);
  }
  {
    const r = await chamar('GET', `/classificacao?id_campeonato=${idCampeonato}`, undefined, {
      auth: false,
    });
    conferir('classificacao zera', r.dados.every(l => l.jogos === 0 && l.pontos === 0));
  }
  {
    const r = await chamar('DELETE', `/partidas/${idPartida}/sumula`);
    conferir('despublicar duas vezes -> 409', r.status === 409);
  }

  // ------------------------------------------------------------ permissao
  secao('permissao entre organizadores');
  {
    // login fixo, nao com Date.now(): senao cada rodada deixa um usuario novo
    // no banco. Na primeira vez cadastra; nas seguintes so loga.
    const outro = 'teste-permissao@varzea.local';
    const senhaOutro = 'teste1234';

    let r = await chamar('POST', '/usuarios', { nome: 'Teste Permissao', login: outro, senha: senhaOutro }, { auth: false });
    if (r.status === 409) {
      r = await chamar('POST', '/rpc/login', { login: outro, senha: senhaOutro }, { auth: false });
    }
    conferir('segundo organizador disponivel', !!r.dados?.token, JSON.stringify(r.dados));

    const tokenAnterior = token;
    token = r.dados.token;

    const p = await chamar('PATCH', `/campeonatos/${idCampeonato}`, { nome: 'Invadido' });
    conferir('outro organizador nao edita -> 403', p.status === 403, JSON.stringify(p.dados));

    const d = await chamar('DELETE', `/campeonatos/${idCampeonato}`);
    conferir('outro organizador nao apaga -> 403', d.status === 403);

    token = tokenAnterior;
  }

  // -------------------------------------------------------------- tabela
  // campeonato proprio: gerar tabela exige agenda sem sumula publicada
  secao('gerar tabela');
  let idTabela = null;
  let idsTabela = [];
  {
    const r = await chamar('POST', '/campeonatos', { nome: `tabela ${Date.now()}` });
    idTabela = r.dados?.id_campeonato;
    conferir('campeonato da tabela criado', r.status === 201, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('POST', `/campeonatos/${idTabela}/rodadas`, {
      data_inicio: '2026-03-07',
    });
    conferir('sem equipe -> 400', r.status === 400, JSON.stringify(r.dados));
  }
  {
    for (const nome of ['Leoes', 'Tigres', 'Aguias', 'Lobos', 'Gavioes']) {
      const r = await chamar('POST', '/equipes', { id_campeonato: idTabela, nome });
      idsTabela.push(r.dados?.id_equipe);
    }
    conferir('5 equipes (numero impar, entra folga)', idsTabela.every(Boolean));
  }
  {
    const r = await chamar('POST', `/campeonatos/${idTabela}/rodadas`, {
      data_inicio: '2026-03-07',
      hora: '16:00',
      local: 'Campo do Bairro',
    });
    conferir('turno gerado: 5 rodadas, 10 jogos', r.dados?.rodadas === 5 && r.dados?.partidas === 10, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('GET', `/partidas?id_campeonato=${idTabela}`, undefined, { auth: false });
    const jogos = r.dados ?? [];
    const pares = new Set(
      jogos.map(p => [p.id_equipe_mandante, p.id_equipe_visitante].sort((a, b) => a - b).join('-')),
    );
    conferir('todo confronto aparece uma vez so', pares.size === 10, `${pares.size}`);
    conferir('toda partida tem rodada', jogos.every(p => p.rodada >= 1 && p.rodada <= 5));
    conferir('hora e local aplicados', jogos.every(p => p.local === 'Campo do Bairro'));
    const porRodada = new Set(jogos.map(p => `${p.rodada}:${String(p.data).slice(0, 10)}`));
    conferir('uma data por rodada, de 7 em 7 dias', porRodada.size === 5, [...porRodada].join(' '));
  }
  {
    const r = await chamar('POST', `/campeonatos/${idTabela}/rodadas`, { data_inicio: '2026-04-01' });
    conferir('regerar sem confirmar -> 409', r.status === 409, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('POST', `/campeonatos/${idTabela}/rodadas`, {
      data_inicio: '2026-04-01',
      turno_e_returno: true,
      substituir: true,
    });
    conferir('substituir gera turno e returno: 10 rodadas, 20 jogos', r.dados?.rodadas === 10 && r.dados?.partidas === 20, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('GET', `/partidas?id_campeonato=${idTabela}`, undefined, { auth: false });
    conferir('tabela antiga foi trocada, nao somada', r.dados?.length === 20, `${r.dados?.length}`);
  }

  // ------------------------------------------------------- editar partida
  secao('editar partida');
  let idEditavel = null;
  {
    const r = await chamar('GET', `/partidas?id_campeonato=${idTabela}`, undefined, { auth: false });
    idEditavel = r.dados[0]?.id_partida;
  }
  {
    const r = await chamar('PATCH', `/partidas/${idEditavel}`, {
      local: 'Estadio Novo',
      hora: '19:30',
    });
    conferir('edita local e hora (200)', r.status === 200, JSON.stringify(r.dados));
    conferir('campo nao enviado fica como estava', r.dados?.rodada === 1, `rodada ${r.dados?.rodada}`);
  }
  {
    const alvo = await chamar('GET', `/partidas/${idEditavel}`, undefined, { auth: false });
    const r = await chamar('PATCH', `/partidas/${idEditavel}`, {
      id_equipe_mandante: alvo.dados.id_equipe_visitante,
    });
    conferir('mandante igual ao visitante -> 400', r.status === 400, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('PATCH', `/partidas/${idEditavel}`, { id_equipe_mandante: idA });
    conferir('equipe de outro campeonato -> 400', r.status === 400, JSON.stringify(r.dados));
  }
  {
    await chamar('PUT', `/partidas/${idEditavel}/sumula`, {
      placar_mandante: 1,
      placar_visitante: 0,
      eventos: [],
      goleiros: [],
    });
    const r = await chamar('PATCH', `/partidas/${idEditavel}`, {
      id_equipe_mandante: idsTabela[4],
    });
    conferir('trocar equipe de partida finalizada -> 409', r.status === 409, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('PATCH', `/partidas/${idEditavel}`, { hora: '20:00' });
    conferir('corrigir hora de finalizada ainda vale', r.status === 200, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('POST', `/campeonatos/${idTabela}/rodadas`, {
      data_inicio: '2026-05-01',
      substituir: true,
    });
    conferir('sumula publicada bloqueia regerar -> 409', r.status === 409, JSON.stringify(r.dados));
  }

  // --------------------------------------------------------------- limpeza
  secao('limpeza');
  {
    const r = await chamar('DELETE', `/campeonatos/${idTabela}`);
    conferir('apaga o campeonato da tabela (204)', r.status === 204, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('DELETE', `/campeonatos/${idCampeonato}`);
    conferir('apaga o campeonato de teste (204)', r.status === 204, JSON.stringify(r.dados));
  }
  {
    const r = await chamar('GET', `/campeonatos/${idCampeonato}`, undefined, { auth: false });
    conferir('campeonato sumiu -> 404', r.status === 404);
  }
  {
    const r = await chamar('GET', `/jogadores?id_equipe=${idA}`, undefined, { auth: false });
    conferir('CASCADE levou o elenco', r.dados.length === 0);
  }

  console.log(`\n${passou} passou, ${falhou} falhou`);
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch(erro => {
  console.error('\nerro inesperado no teste:', erro);
  process.exit(1);
});
