import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ callDeepSeek: vi.fn() }));
vi.mock('./deepseek.js', () => ({
  callDeepSeek: mock.callDeepSeek,
  DeepSeekUnavailableError: class DeepSeekUnavailableError extends Error {},
}));

import { createApiServer } from './http.js';

type Message = { role: 'user' | 'assistant'; content: string; issueId: string };
type Reply = {
  reply: string;
  analysis: { primary_response_strategy: string; help_progress: string };
};

async function localChat(messages: Message[], currentIssueId = 'issue-one'): Promise<Reply> {
  const server = createApiServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentIssueId,
        issue: { issue_id: currentIssueId, status: 'ACTIVE' },
        messages,
      }),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as Reply;
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

describe('D11.10 local Node /api/chat dialogue parity (mock only)', () => {
  it('陈述式 AI 回复后说“然后呢”，进入 CONTINUE 并剔除机械追问', async () => {
    mock.callDeepSeek.mockResolvedValue('这里其实有两层压力：事情确实多，想到必须全部做完时又感觉被压住了。你想先处理哪一头？');
    const response = await localChat([
      { role: 'user', issueId: 'issue-one', content: '最近任务量很大很重，想到全部做完就觉得压得慌。' },
      { role: 'assistant', issueId: 'issue-one', content: '这么多任务堆在一起，还没开始就觉得重，这确实很消耗人。' },
      { role: 'user', issueId: 'issue-one', content: '然后呢' },
    ]);
    expect(response.analysis.primary_response_strategy).toBe('CONTINUE');
    expect(response.reply).toContain('两层压力');
    expect(response.reply).not.toMatch(/[？?]/);
    expect(mock.callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it('上一条 AI 是提问时，不误判为陈述式续接', async () => {
    mock.callDeepSeek.mockReset().mockResolvedValue('可以接着说说最近发生的那件事。');
    const response = await localChat([
      { role: 'user', issueId: 'issue-one', content: '最近工作上有很多事在探索。' },
      { role: 'assistant', issueId: 'issue-one', content: '最近工作上哪件事最让你在意？' },
      { role: 'user', issueId: 'issue-one', content: '然后呢' },
    ]);
    expect(response.analysis.primary_response_strategy).not.toBe('CONTINUE');
  });

  it('不同 Issue 的 AI 回复不参与续接判定', async () => {
    mock.callDeepSeek.mockReset().mockResolvedValue('先沿着当前这件事继续。');
    const response = await localChat([
      { role: 'user', issueId: 'issue-one', content: '工作任务很多。' },
      { role: 'assistant', issueId: 'issue-other', content: '这件事让你感觉很沉重。' },
      { role: 'user', issueId: 'issue-one', content: '然后呢' },
    ]);
    expect(response.analysis.primary_response_strategy).not.toBe('CONTINUE');
  });

  it('反馈问诊感时，模型输出损坏后仍引用同 Issue 用户事实提供新视角', async () => {
    mock.callDeepSeek.mockReset().mockResolvedValue('{bad-json');
    const response = await localChat([
      { role: 'user', issueId: 'issue-one', content: '最近任务量很大很重，想到全部做完就觉得压得慌。' },
      { role: 'assistant', issueId: 'issue-one', content: '这种情况持续多久了？' },
      { role: 'user', issueId: 'issue-one', content: '你一直问问问，像在问诊，没有启发' },
    ]);
    expect(response.analysis.help_progress).toBe('NO_HELP');
    expect(response.reply).toContain('两层压力');
    expect(response.reply).not.toMatch(/[？?]/);
    expect(response.reply).not.toMatch(/预约|真人/);
  });
});
