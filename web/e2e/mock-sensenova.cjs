/**
 * 模拟 SenseNova（OpenAI 兼容接口），供端到端测试使用。
 *
 * 为什么需要它：流式生成涉及 SDK 解析 -> 后端 SSE -> 代理 -> 浏览器 整条链路，
 * 只测到接口层无法覆盖。用桩服务可以在不消耗真实额度、不依赖网络的前提下
 * 跑通完整链路。
 *
 * 启动：node e2e/mock-sensenova.cjs
 * 环境：MOCK_PORT（默认 3999）、MOCK_REPLY（强制固定某一份回复内容）
 *
 * 回复内容按提示词分发：后端有两条生成链路（课后回访、听评课报告），
 * 各自的输出格式完全不同——回访是多板块各一段 + 两段收尾，听评课报告是
 * 【课堂内容】三段。只给一份固定回复会同时喂给两边，断言必有一边崩，
 * 所以这里按提示词内容挑对应的一份。
 */
const http = require('http');

const PORT = parseInt(process.env.MOCK_PORT || '3999', 10);
// 分片间隔：E2E 里调大可稳定观察到"逐步出现"的过程
const CHUNK_DELAY_MS = parseInt(process.env.MOCK_CHUNK_DELAY_MS || '25', 10);

// —— 课后回访：默认勾选的 5 个板块各一段 + 学生收获 + 课后任务。
// 形态必须跟真实提示词一致，字数要落在 5 个板块的 200-300 区间内，
// 前端才算「字数合格」、保存按钮才走「保存并归档到学生档案」。
const FOLLOWUP_REPLY = [
  '【课程主题】本节课讲了异分母分数加减法，重点是通分，进度到练习巩固。',
  '【课堂总结】小明这节课把通分原理理解得比较到位，听讲专注、主动举手，卡在通分那一步容易漏乘分子。',
  '【作业批改】批改了练习册第12页作业，错在异分母通分漏乘分子那两题，已逐题订正。',
  '【笔记/解题痕迹】笔记完整，在通分例题旁标注了步骤。',
  '【作业布置】布置练习册第15页1到8题，重点练通分，约20分钟。',
  '【学生收获】小明这次通分原理理解得比较到位，是收获最大的一点，独立计算速度还卡着。',
  '【课后任务】做练习册第15页1到8题，再每天10道口算，做完把错题照片发给我。',
].join('\n');

// —— 听评课报告：【听课人评价】8 个维度 + 【综合评价与建议】四块。
// 形态必须跟真实提示词一致，否则 Word 导出的评价格子和综合三块都是空的，
// 端到端就测不到真实的填充效果了。
const OBSERVATION_REPLY = [
  '【听课人评价】',
  '教学目标：目标明确，紧扣课标与学生实际，能落实到可观察的学习行为。',
  '教学内容：重难点突出，先讲通分原理再练计算，容量适中、安排合理。',
  '教学方法：启发引导得当，用数轴与图形直观演示，贴合 1对1 学情。',
  '学生参与度与学习状态：学生专注度较高，主动回应三次，思维活跃。',
  '教学过程：环节完整，导入到讲解再到练习过渡自然，练习节奏偏快。',
  '教师素养：教态自然大方，语言清晰，板书规范。',
  '教学效果：当堂掌握通分方法，目标达成度良好，计算速度仍有提升空间。',
  '特色与创新：用数轴配合图形演示通分，把抽象的分数单位讲得看得见。',
  '',
  '【综合评价与建议】',
  '一、本节课亮点：',
  '用数轴和图形演示通分，把抽象的分数单位讲得直观可感。',
  '二、有待优化的部分：',
  '练习环节节奏偏快，学生独立完成后缺少当堂反馈。',
  '三、教学建议：',
  '1. 练习后安排两分钟当堂订正，及时反馈巩固通分步骤。',
  '2. 分层布置练习，学有余力的部分再补一道延伸题。',
  '四、总体评价等级：良好',
].join('\n');

// —— 月度总结的「AI 编写」：7 行 emoji 段落，跟输入框占位符一一对应。
const REPORT_SUMMARY_REPLY = [
  '📚课堂情况：本月计划5次课，实际完成5次，出勤正常，节奏稳定。',
  '📖学习内容：围绕异分母分数加减法展开，从通分原理讲到独立计算，逐步进入练习巩固。',
  '🎯本月收获：这次通分原理理解得比较到位，是收获最大的一点，通分的道理能自己讲出来。',
  '🏆进步表现：课堂专注度明显提升，主动回应的次数比以前多，讲题时愿意先说思路再动笔。',
  '📝本月不足：独立计算速度还卡着，通分那一步容易漏乘分子，做完习惯不回读检查。',
  '💡建议：每天10道口算保持手感，错的两类题各整理一遍，做题时提醒自己回头核对分子。',
  '🎯下月目标：把通分计算做稳，练习册相关题目独立完成，错漏率明显降下来。',
].join('\n');

// —— 月度规划的「AI 编写」：第一行总括，后面按课程内容分点。
const REPORT_PLAN_REPLY = [
  '本月计划完成5次课，重点在把通分计算做稳，并进入新的分数运算内容。',
  '1. 异分母分数加减法练习巩固，让孩子独立完成练习册对应题目，通分步骤不漏分子。',
  '2. 分数混合运算入门，先掌握运算顺序，再结合通分做分步练习。',
  '3. 每天10道口算保持手感，错题当天订正并回读核对。',
].join('\n');

/** 按提示词挑对应的一份回复；提示词里取不到内容时退回回访那份 */
function replyFor(payload) {
  const prompt = (payload.messages || [])
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n');

  if (prompt.includes('评课维度') || prompt.includes('被听课老师')) return OBSERVATION_REPLY;
  if (prompt.includes('请写这一块报告的本月总结')) return REPORT_SUMMARY_REPLY;
  if (prompt.includes('请写这一块报告的课程规划说明')) return REPORT_PLAN_REPLY;

  // W8: 后端 prompt 措辞改动时这里会静默退到 FOLLOWUP_REPLY，断言可能误报。
  // 加防御性日志：CI 里看见这行就该回头更新匹配串。
  console.warn(
    '[mock-sensenova] replyFor: 未命中已知提示词，回退到 FOLLOWUP_REPLY。' +
      '若为新增链路，请补充匹配串。prompt 前 200 字：' +
      prompt.slice(0, 200),
  );
  return FOLLOWUP_REPLY;
}

/** 纯文字字数（与后端口径一致：不含空白与标点） */
function countWords(text) {
  return text.replace(/[\s\p{P}\p{S}]/gu, '').length;
}

const server = http.createServer((req, res) => {
  // 探活端点，供 Playwright webServer 等待就绪
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        followupWords: countWords(FOLLOWUP_REPLY),
        observationWords: countWords(OBSERVATION_REPLY),
      }),
    );
    return;
  }

  if (!req.url.includes('/chat/completions')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
    return;
  }

  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let payload = {};
    try {
      payload = JSON.parse(body);
    } catch {
      /* 忽略解析失败 */
    }

    // MOCK_REPLY 优先级最高，方便单个用例钉死一份回复
    const REPLY = process.env.MOCK_REPLY || replyFor(payload);

    // ===== 流式 =====
    if (payload.stream) {
      // Connection: close —— 本地 Node 24 + macOS 的 undici 读「keep-alive + res.end()」
      // 的 SSE 收尾会报 Premature close（CI 的 Linux/Node26 没这问题）。
      // 服务端主动关连接对 SSE 客户端完全合法，也让桩服务跨环境行为一致。
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'close',
      });

      const SIZE = 12;
      const chunks = [];
      for (let i = 0; i < REPLY.length; i += SIZE) chunks.push(REPLY.slice(i, i + SIZE));

      let i = 0;
      const timer = setInterval(() => {
        if (i >= chunks.length) {
          clearInterval(timer);
          res.write(
            'data: ' +
              JSON.stringify({
                id: 'mock',
                object: 'chat.completion.chunk',
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              }) +
              '\n\n',
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'mock',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content: chunks[i] }, finish_reason: null }],
            }) +
            '\n\n',
        );
        i++;
      }, CHUNK_DELAY_MS);

      // 注意：必须监听 res 而非 req —— req 的 close 在请求体读完时就会触发，
      // 会把定时器提前清掉（这个坑前后踩了两次）。
      res.on('close', () => clearInterval(timer));
      return;
    }

    // ===== 非流式 =====
    // 必须显式给 Content-Length：不设时 Node 走 chunked 编码，
    // OpenAI SDK 4.x 的 fetch 栈对「keep-alive + chunked」的非流式响应会报
    // "Invalid response body ...: Premature close"（流式那一路是 SSE，不受影响）。
    // 真实的 OpenAI 兼容服务都会带 Content-Length，这里补齐才是等价行为。
    const nonStreamBody = JSON.stringify({
      id: 'mock',
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: payload.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content: REPLY }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
    });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(nonStreamBody),
    });
    res.end(nonStreamBody);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    '[mock-sensenova] listening on 127.0.0.1:' +
      PORT +
      ' | 回访回复 ' +
      countWords(FOLLOWUP_REPLY) +
      ' 字 / 评课回复 ' +
      countWords(OBSERVATION_REPLY) +
      ' 字' +
      ' / 月度总结 ' +
      countWords(REPORT_SUMMARY_REPLY) +
      ' 字 / 月度规划 ' +
      countWords(REPORT_PLAN_REPLY) +
      ' 字' +
      ' | 分片间隔 ' +
      CHUNK_DELAY_MS +
      'ms',
  );
});
