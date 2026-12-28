"use strict";

function compactBriefingPayload(briefing) {
  if (!briefing || typeof briefing !== "object") return briefing;
  const clone = {
    ...briefing,
    items: compactItems(briefing.items, 15),
    personalizedRecommendations: compactItems(briefing.personalizedRecommendations, 15),
    situationalBriefing: compactItems(briefing.situationalBriefing, 15),
    personMentions: compactItems(briefing.personMentions, 6),
    tasks: compactItems(briefing.tasks, 5),
    notifications: compactItems(briefing.notifications, 6),
    evidence: [],
    topicMemory: [],
    signals: [],
    sources: [],
    rawItems: [],
    politicalSignals: [],
    politicalItems: [],
    relevanceScores: [],
    topics: (briefing.topics || []).slice(0, 8),
    homeSections: compactHomeSections(briefing.homeSections)
  };
  if (briefing.vortagBriefing) clone.vortagBriefing = { ...briefing.vortagBriefing, items: compactItems(briefing.vortagBriefing.items, 15) };
  if (briefing.themeOfDay) clone.themeOfDay = compactItem(briefing.themeOfDay);
  if (briefing.chanceOfDay) clone.chanceOfDay = compactItem(briefing.chanceOfDay);
  if (briefing.riskOfDay) clone.riskOfDay = compactItem(briefing.riskOfDay);
  return clone;
}

function compactHomeSections(homeSections) {
  if (!homeSections || typeof homeSections !== "object") return homeSections;
  return {
    topTasks: compactHomeItems(homeSections.topTasks, 3),
    changedSinceLastVisit: compactHomeItems(homeSections.changedSinceLastVisit, 3),
    needsAttention: compactHomeItems(homeSections.needsAttention, 3),
    opportunities: compactHomeItems(homeSections.opportunities, 3),
    risks: compactHomeItems(homeSections.risks, 3),
    situational: compactHomeItems(homeSections.situational, 3),
    governmentPlans: compactHomeItems(homeSections.governmentPlans, 3),
    partyFaction: compactHomeItems(homeSections.partyFaction, 3)
  };
}

function compactItems(items, limit) {
  return Array.isArray(items) ? items.slice(0, limit).map(compactItem) : [];
}

function compactHomeItems(items, limit) {
  return Array.isArray(items) ? items.slice(0, limit).map(compactHomeItem).filter(Boolean) : [];
}

function compactHomeItem(item) {
  if (!item || typeof item !== "object") return item;
  return {
    id: item.id,
    signalId: item.signalId || item.signal_id,
    title: item.title,
    priority: item.current_priority || item.priority,
    priorityLabel: item.priorityLabel || item.current_priority || item.priority,
    priorityType: item.priorityType,
    relevanceScore: item.relevanceScore || item.relevance_score || item.finalScore,
    summary: truncateText(item.summary, 220),
    action: truncateText(item.action || item.recommended_action || item.recommendedAction, 260),
    whyItMatters: truncateText(item.whyItMatters || item.personal_relevance_explanation || item.personalRelevanceExplanation, 260),
    personalRelevanceExplanation: truncateText(item.personalRelevanceExplanation, 260),
    inaction: truncateText(item.inaction || item.consequence_if_ignored || item.consequenceIfIgnored, 260),
    consequenceIfIgnored: truncateText(item.consequenceIfIgnored, 260),
    opportunity: truncateText(item.opportunity || item.possible_upside || item.possibleUpside, 220),
    possibleUpside: truncateText(item.possibleUpside, 220),
    estimatedTime: item.estimatedTime || (item.estimated_effort_minutes ? `${item.estimated_effort_minutes} Min.` : undefined),
    deadline: item.deadline,
    statusChange: item.statusChange || item.status_change,
    changeReason: truncateText(item.changeReason || item.change_reason, 220),
    lageMovement: item.lageMovement,
    lageMovementReason: truncateText(item.lageMovementReason || item.lageMovement?.reason, 220),
    lageDevelopment: truncateText(item.lageDevelopment || item.lageMovement?.development, 220),
    sourceFreshness: item.sourceFreshness || item.lageMovement?.sourceFreshness,
    priorityTrend: item.priorityTrend || item.lageMovement?.priorityTrend,
    contextType: item.contextType,
    sourceName: item.sourceName,
    sourceType: item.sourceType,
    ...(item.sourceNotice ? { sourceNotice: item.sourceNotice } : {}),
    url: item.url,
    itemUrl: item.itemUrl,
    sourceUrl: item.sourceUrl,
    linkType: item.linkType,
    publishedAt: item.publishedAt,
    retrievedAt: item.retrievedAt,
    relevanceReason: truncateText(item.relevanceReason, 180),
    primarySource: compactSource(item.primarySource || item.sources?.[0] || item),
    sources: compactSources(item.sources, 2)
  };
}

function compactItem(item) {
  if (!item || typeof item !== "object") return item;
  const compact = { ...item };
  delete compact.memory;
  delete compact.relevanceBreakdown;
  delete compact.sourceBasis;
  delete compact.referent_audit;
  // Quellenpflicht-Sprint 2026-08-22: Kappung 2 -> 5, damit die sichtbare Buero-
  // Quellenliste und ihr Zaehler die unterschiedlichen oeffnenden Quellen eines
  // Entwurfs real abbilden koennen (vorher konnte der Zaehler nie ueber 2 steigen).
  compact.sources = compactSources(item.sources, 5);
  compact.primarySource = compactSource(item.primarySource || compact.sources?.[0]);
  compact.content = truncateText(compact.content, 360);
  compact.excerpt = truncateText(compact.excerpt, 360);
  compact.summary = truncateText(compact.summary, 520);
  compact.whyItMatters = truncateText(compact.whyItMatters, 520);
  compact.recommendedAction = truncateText(compact.recommendedAction, 520);
  compact.lageMovementReason = truncateText(compact.lageMovementReason || compact.lageMovement?.reason, 260);
  compact.lageDevelopment = truncateText(compact.lageDevelopment || compact.lageMovement?.development, 260);
  if (compact.lageMovement && typeof compact.lageMovement === "object") {
    compact.lageMovement = {
      ...compact.lageMovement,
      reason: truncateText(compact.lageMovement.reason, 260),
      development: truncateText(compact.lageMovement.development, 260)
    };
  }
  if (compact.taskTemplate) compact.taskTemplate = compactTaskTemplate(compact.taskTemplate);
  return compact;
}

function compactTaskTemplate(task) {
  if (!task || typeof task !== "object") return task;
  return {
    ...task,
    description: truncateText(task.description, 520),
    sources: compactSources(task.sources, 1),
    primarySource: compactSource(task.primarySource || task.sources?.[0])
  };
}

function compactSources(sources, limit) {
  return Array.isArray(sources) ? sources.slice(0, limit).map(compactSource).filter(Boolean) : [];
}

function compactSource(source) {
  if (!source || typeof source !== "object") return null;
  return {
    sourceName: source.sourceName || source.name,
    sourceType: source.sourceType || source.type,
    ...(source.sourceNotice ? { sourceNotice: source.sourceNotice } : {}),
    sourceUrl: source.sourceUrl,
    url: source.url,
    itemUrl: source.itemUrl || source.url,
    linkType: source.linkType,
    publishedAt: source.publishedAt,
    retrievedAt: source.retrievedAt,
    // Artikeltitel fuer die sichtbare Buero-Quellenliste (Quellenpflicht-Sprint).
    title: truncateText(source.title, 120),
    // V3 document texts arrive as summary. Preserve them in the compact read
    // response; editorial relevance is not original source evidence.
    excerpt: truncateText(source.excerpt || source.summary || source.content, 160),
    confidence: source.confidence
  };
}

function truncateText(value, maxLength) {
  const text = String(value || "");
  if (text.length <= maxLength) return value;
  return `${text.slice(0, maxLength - 1).trim()}…`;
}

module.exports = { compactBriefingPayload };
