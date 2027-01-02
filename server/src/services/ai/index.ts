/**
 * AI 服务统一入口
 *
 * 内部已拆分为多个模块，这里统一导出保持向后兼容：
 * - gate.ts: 并发闸门 + 优先级队列
 * - streamWatchdog.ts: 流式空闲看门狗
 * - promptBuilder.ts: 提示词构建
 * - chat.ts: 通用聊天能力
 * - multimodal.ts: 多模态观察提取
 * - prompt.ts: 提示词模板与解析
 * - client.ts: OpenAI 客户端
 * - utils.ts: 工具函数
 * - examAnalysis.ts: 阶测错因分析
 * - knowledge/graph.ts: 知识图谱
 */

// Re-export getAiConfig for use by other services (e.g., reportAi.ts)
export { getAiConfig } from '../../config/settings.js';

// ============ 并发闸门 + 优先级队列 (gate.ts) ============
export type { AiTaskPriority } from './gate.js';
export {
  MAX_CONCURRENT_AI,
  MAX_CONCURRENT_AI_GLOBAL,
  PRIORITY_LIMITS,
  AI_QUEUE_TIMEOUT_MS,
  AiQueueTimeoutError,
  acquireAiSlot,
  releaseAiSlot,
  withAiSlot,
  withUserAiSlot,
  getAiInFlightCount,
  getAiQueueDepth,
  resetAiGate,
} from './gate.js';

// ============ 流式空闲看门狗 (streamWatchdog.ts) ============
export { AiStreamIdleError, startStreamWatchdog, type StreamWatchdog } from './streamWatchdog.js';

// ============ 提示词构建 (promptBuilder.ts) ============
export { buildUserContent, buildRequest, buildChatRequest } from './promptBuilder.js';

// ============ 通用聊天能力 (chat.ts) ============
export type { ChatMessage, ChatOptions } from './chat.js';
export {
  generateChatOnce,
  streamChat,
  setChatGenerator,
  setChatStreamer,
  resetChatGenerator,
  runChatOnce,
  runChatStream,
} from './chat.js';

// ============ 多模态观察提取 (multimodal.ts) ============
export type { MultimodalObservation, MultimodalObservationsResult } from './multimodal.js';
export {
  extractMultimodalObservations,
  parseMultimodalObservations,
  multimodalObservationsToText,
  MULTIMODAL_RESPONSE_FORMAT,
  MULTIMODAL_OBSERVATIONS_SCHEMA,
} from './multimodal.js';

// ============ 核心生成能力（回访专用） ============
export {
  generateOnce,
  streamOnce,
  runFollowUpGeneration,
  runStreamGeneration,
  retryGeneration,
  setFollowUpGenerator,
  setFollowUpStreamer,
  resetFollowUpGenerator,
  type StructuredFollowUpResult,
  type FollowUpGenerateParams,
  type FollowUpHistoryItem,
} from './core.js';

// ============ 错误描述 ============
export { describeAiError } from './errors.js';

// ============ 从 prompt.ts 导出的工具 ============
export {
  followUpWordRangeForParams,
  isWordCountOk,
  MODULE_GUIDANCE,
  structuredToText,
  parseStructuredOutput,
  STRUCTURED_RESPONSE_FORMAT,
  STRUCTURED_FOLLOWUP_SCHEMA,
  STRUCTURED_BLOCKS,
  type StructuredBlockKey,
} from './prompt.js';

// ============ 从 utils.ts 导出的工具 ============
export { countWords, imageToBase64DataUrl, correctionText, MIN_WORDS, MAX_WORDS } from './utils.js';

export { getSharedClient, getClient } from './client.js';
export { recordAiMetrics, createUsageSink, pickUsage, type AiUsageSink, type AiStreamUsage } from '../aiMetrics.js';

// ============ 知识图谱 ============
export {
  extractKnowledgePoints,
  upsertKnowledgePoints,
  getKnowledgeRadar,
  getWeakPoints,
  recommendRemedialExercises,
  buildKnowledgeExtractionPrompt,
  KNOWLEDGE_EXTRACTION_SCHEMA,
  type ExtractedKnowledgePoint,
  type KnowledgeExtractionResult,
  type KnowledgePointCategory,
} from '../knowledge/graph.js';

// ============ 阶测错因分析 ============
export {
  analyzeExam,
  getExamAnalysis,
  getStudentMistakeTrend,
  buildExamAnalysisPrompt,
  MISTAKE_TAG_TAXONOMY,
  type ExamQuestionAnalysis,
  type ExamAnalysisResult,
  type MistakePrimaryTag,
  type MistakeSecondaryTag,
} from './examAnalysis.js';
