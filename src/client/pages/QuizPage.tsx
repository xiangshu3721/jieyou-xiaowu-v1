import { useState } from 'react';
import { apiBaseUrl, appBaseUrl, appPath } from '../api.js';
import { BottomTabBar } from '../components/BottomTabBar.js';
import { evaluateQuiz, getQuizById, LIGHT_QUIZZES, recordQuizHistory, saveBookingAttribution, saveTriageDraft, type QuizDefinition, type QuizResult } from '../data/quizzes.js';
import { trackOperationsFunnelEvent } from '../operations-analytics.js';
import { readAppRoute } from '../router.js';

export function QuizPage() {
  const initialId = new URLSearchParams(readAppRoute(location, appBaseUrl).search).get('id');
  const [selectedQuiz, setSelectedQuiz] = useState<QuizDefinition | null>(() => getQuizById(initialId));
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<QuizResult | null>(null);

  function startQuiz(quiz: QuizDefinition) {
    setSelectedQuiz(quiz);
    setStep(0);
    setAnswers([]);
    setResult(null);
  }

  function chooseOption(score: number) {
    if (!selectedQuiz) return;
    const nextAnswers = [...answers];
    nextAnswers[step] = score;
    setAnswers(nextAnswers);
    if (step + 1 >= selectedQuiz.questions.length) {
      const evaluated = evaluateQuiz(selectedQuiz.id, nextAnswers);
      recordQuizHistory(evaluated);
      trackOperationsFunnelEvent(apiBaseUrl, 'QUIZ_COMPLETED');
      setResult(evaluated);
    } else {
      setStep(step + 1);
    }
  }

  function goToBookingWithResult(quizResult: QuizResult) {
    saveBookingAttribution({
      source: '3分钟自测',
      quizLabel: `${quizResult.quizTitle}（${quizResult.levelLabel}）`,
    });
    trackOperationsFunnelEvent(apiBaseUrl, 'BOOKING_CTA_CLICKED');
    saveTriageDraft({
      source: 'quiz',
      label: `${quizResult.quizTitle}（${quizResult.levelLabel}）`,
      summary: quizResult.bookingPrefill,
      createdAt: new Date().toISOString(),
    });
    location.href = appPath('/booking');
  }

  function goToCardWithResult(quizResult: QuizResult) {
    saveTriageDraft({
      source: 'quiz',
      label: quizResult.quizTitle,
      summary: `刚做完「${quizResult.quizTitle}」（${quizResult.levelLabel}），想抽一张解忧卡理理当下心情。`,
      createdAt: new Date().toISOString(),
    });
    location.href = appPath('/chat?action=draw');
  }

  return <div className="app-shell has-bottom-tab">
    <main className="form-page triage-page">
      {!selectedQuiz && <>
        <div className="page-heading">
          <div className="form-page-top">
            <button className="back-button" type="button" onClick={() => { location.href = appPath('/'); }}>返回首页</button>
          </div>
          <p className="eyebrow">3 分钟匿名轻测评</p>
          <h1>先看清当下状态，<br /><em>不用一个人猜。</em></h1>
          <p>完全匿名、仅在当前浏览器计算，结果仅供自我觉察，不构成医学诊断。</p>
        </div>

        <section className="triage-card-grid">
          {LIGHT_QUIZZES.map((quiz) => <button key={quiz.id} type="button" className="triage-entry-card" onClick={() => startQuiz(quiz)}>
            <div className="triage-entry-top">
              <span className="triage-pill">{quiz.tag}</span>
              <span className="triage-meta">{quiz.duration}</span>
            </div>
            <strong>{quiz.title}</strong>
            <p>{quiz.subtitle}</p>
            <span className="triage-entry-cta">开始自测 →</span>
          </button>)}
        </section>

        <section className="form-card triage-reassure-box">
          <p>不想做题也没关系：你也可以直接去 <a href={appPath('/chat?action=draw')}>抽一张解忧卡</a>，或者 <a href={appPath('/booking')}>预约真人导师 1v1</a>。</p>
        </section>
      </>}

      {selectedQuiz && !result && <>
        <div className="page-heading">
          <div className="form-page-top">
            <button className="back-button" type="button" onClick={() => { if (step > 0) setStep(step - 1); else setSelectedQuiz(null); }}>
              {step > 0 ? '上一题' : '更换自测'}
            </button>
            <span className="triage-progress-label">{step + 1} / {selectedQuiz.questions.length}</span>
          </div>
          <p className="eyebrow">{selectedQuiz.title}</p>
          <div className="triage-progress-bar" aria-hidden="true">
            <span style={{ width: `${Math.round(((step + 1) / selectedQuiz.questions.length) * 100)}%` }} />
          </div>
        </div>

        <section className="form-card quiz-question-card">
          <h2 className="quiz-question-title">{selectedQuiz.questions[step]}</h2>
          <div className="quiz-option-list">
            {selectedQuiz.options.map((option) => <button
              key={option.label}
              type="button"
              className={`quiz-option-button ${answers[step] === option.score ? 'is-selected' : ''}`}
              onClick={() => chooseOption(option.score)}
            >
              <span>{option.label}</span>
              <span aria-hidden="true">→</span>
            </button>)}
          </div>
        </section>
      </>}

      {selectedQuiz && result && <>
        <div className="page-heading">
          <div className="form-page-top">
            <button className="back-button" type="button" onClick={() => { setSelectedQuiz(null); setResult(null); }}>返回自测列表</button>
          </div>
          <p className="eyebrow">{result.quizTitle} · 自我觉察结果</p>
          <h1>{result.levelLabel}</h1>
        </div>

        <section className={`form-card quiz-result-card level-${result.level}`}>
          <div className="quiz-score-row">
            <span>本次参考分</span>
            <strong>{result.score} / {result.maxScore}</strong>
          </div>
          <p className="quiz-result-summary">{result.summary}</p>
          <ul className="quiz-tips">
            {result.tips.map((tip) => <li key={tip}>{tip}</li>)}
          </ul>
          <p className="helper">提示：轻测评仅用于日常自我了解，不能替代医生或持证心理专业人员的临床评估。</p>

          <div className="quiz-result-actions">
            {result.level === 'mild' ? <>
              <button className="primary-button large full" type="button" onClick={() => goToCardWithResult(result)}>抽一张解忧卡 · 5 分钟轻量梳理</button>
              <button className="secondary-button full" type="button" onClick={() => goToBookingWithResult(result)}>预约真人导师 1v1</button>
            </> : <>
              <button className="primary-button large full" type="button" onClick={() => goToBookingWithResult(result)}>预约真人导师 1v1（自动带入简报）</button>
              <button className="secondary-button full" type="button" onClick={() => goToCardWithResult(result)}>先抽一张解忧卡 · 5 分钟闪电梳理</button>
            </>}
            <button className="text-button" type="button" onClick={() => startQuiz(selectedQuiz)}>重新测一次</button>
          </div>
        </section>
      </>}
    </main>
    <BottomTabBar active="quiz" />
  </div>;
}
