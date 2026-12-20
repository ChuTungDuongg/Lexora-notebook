/** Additional local-only regression tests. Run through chat-browser-qa.mjs. */
import assert from "node:assert/strict";

export async function testInteractions({
  cdp, evalJs, waitFor, networkEvents, countTurnPosts, countLegacyQaPosts, record, mode,
}) {
  const query = (id) => `document.querySelector('[data-testid="${id}"]')`;
  const run = (expr) => evalJs(cdp, `return (${expr});`);
  const until = (expr, label) => waitFor(cdp, `return Boolean(${expr});`, 25000, label);
  const turns = () => networkEvents.filter((e) => e.method === "POST" && e.path.endsWith("/turns"));
  const decisions = () => networkEvents.filter((e) => e.method === "POST" && e.path.split("?")[0].endsWith("/decisions"));
  const click = async (id) => {
    await until(`${query(id)} && !${query(id)}.disabled`, id);
    await evalJs(cdp, `const el=${query(id)};
      el.scrollIntoView({block:"center",behavior:"instant"});
      el.dispatchEvent(new MouseEvent("click", {bubbles:true,cancelable:true,view:window}));`);
  };
  const fill = async (id, value) => {
    await evalJs(cdp, `const el=${query(id)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input",{bubbles:true}));`);
    await until(`${query(id)}.value === ${JSON.stringify(value)}`, id + " value");
  };
  const assistants = 'document.querySelectorAll(\'[data-testid="chat-message-assistant"]\')';
  const completed = (n) => until(`${assistants}.length === ${n} && !${query("chat-run-progress")}`, "complete reply " + n);
  const ask = async (question) => {
    const before = countTurnPosts();
    const n = await run(assistants + ".length");
    await fill("chat-composer-input", question);
    await click("chat-send-btn");
    await completed(n + 1);
    assert.equal(countTurnPosts(), before + 1, "one explicit send per request");
    return turns().at(-1);
  };
  const pass = (label) => record(label, "PASS");
  if (mode === "lesson") {
    await ask("CI/CD hoạt động thế nào? Cho mình thử khi một bài kiểm thử bị lỗi.");
    const lesson = (part) => query("interactive-lesson-" + part);
    const active = (part) => `${lesson(part)}?.getAttribute('aria-pressed') === 'true'`;
    let inputs = 0;
    const choose = async (part) => { await click("interactive-lesson-" + part); inputs++; };
    const gate = async (n, state) => {
      await until(`${lesson("gate")}?.textContent.includes("${n}/4") && ${active("branch-" + state)}`, state);
      assert.equal(await run(`Boolean(${lesson("after")})`), state === "allowed");
    };
    await gate(4, "allowed");
    const origin = await run(`${assistants}[0].dataset.messageId`);
    const before = countTurnPosts();
    await choose("step-1");
    await choose("fail");
    await gate(3, "blocked");
    await until(`${lesson("blocked-status")}.textContent.includes("Integration Test")`, "block release");
    await choose("entry");
    await choose("ask");
    await until(`${query("chat-quote-chip")}?.textContent.includes("Mở Pull Request")`, "entry quote");
    await choose("step-1");
    await choose("pass");
    await gate(4, "allowed");
    pass("gate_block_restore_and_entry");
    await choose("tab-pyramid");
    await choose("tier-2");
    await until(active("tier-2"), "E2E active");
    assert.ok(await run(`${query("interactive-lesson")}.innerText.includes("Đăng nhập")`));
    pass("tier_example");
    await choose("tab-chart");
    const readout = async (workers, min) => {
      await until(`${lesson("slider")}?.value === "${workers}" &&
        ${lesson("readout")}?.firstElementChild.textContent.trim() === "${min} phút" &&
        ${active("chart-point-" + workers)}`, workers + " worker duration");
    };
    await readout(2, 14);
    for (const [n, minutes] of [[1,26],[2,14],[4,8],[8,5]]) {
      // Hit test the SVG group at its center, including the gap above the axis label.
      const xy = await evalJs(cdp, `const el=${lesson("chart-point-" + n)};
        el.scrollIntoView({behavior:"instant", block:"center"});
        const r=el.getBoundingClientRect();
        const x=r.left+r.width/2,y=r.top+r.height/2;
        return {x,y,hit:el.contains(document.elementFromPoint(x,y))};`);
      assert.ok(xy.hit, "point is clickable " + n);
      for (const type of ["mousePressed","mouseReleased"]) {
        await cdp.send("Input.dispatchMouseEvent", {type, x:xy.x, y:xy.y, button:"left", clickCount:1});
      }
      inputs++;
      await readout(n, minutes);
    }
    await fill("interactive-lesson-slider", "4");
    await readout(4, 8);
    await choose("ask");
    await until(`document.querySelectorAll('[data-testid="chat-quote-chip"]').length === 2`, "two draft quotes");
    pass("points_slider_and_quote");
    await choose("tab-quiz");
    await choose("quiz-choice-0");
    await until(`${lesson("quiz-feedback")}?.textContent.includes("Một hàm")`, "wrong feedback");
    await choose("quiz-retry");
    await until(`!${lesson("quiz-feedback")}`, "retry");
    await choose("quiz-choice-1");
    await until(`${lesson("quiz-feedback")}?.textContent.includes("Đúng rồi")`, "right feedback");
    await choose("quiz-review");
    await until(active("tier-1"), "review integration");
    await choose("text-toggle");
    const times = await run(`Array.from(${lesson("text-equivalent")}.querySelectorAll("tbody tr"), r => parseInt(r.cells[1].innerText,10))`);
    assert.deepEqual(times, [26,14,10,8,7,6,6,5]);
    await choose("reset");
    await gate(4,"allowed");
    pass("quiz_retry_review_text_and_reset");
    await cdp.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
    for (const tab of ["flow","pyramid","chart","quiz"]) {
      await choose("tab-" + tab);
      await until(`${lesson("tab-" + tab)}.getAttribute("aria-selected") === "true"`, "mobile tab " + tab);
      assert.ok(await run("document.documentElement.scrollWidth <= innerWidth && innerWidth === 390"));
      if (tab === "chart") await readout(2,14);
    }
    assert.ok(await run(`(() => {const el=${query("chat-attach-image-btn")};
      const r=el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()`));
    pass("mobile_390_all_views_and_attachment");
    assert.ok(inputs >= 20);
    assert.equal(countTurnPosts(),before);
    assert.equal(countLegacyQaPosts(),0);
    pass("no_model_post_after_" + inputs + "_local_interactions");
    const sent = await ask("Giải thích hai phần mình đã chọn.");
    const anchors = sent.body.annotations;
    assert.deepEqual(anchors.map(a=>a.value), ["flow_entry_1","workers_4"]);
    assert.ok(anchors.every(a=>a.message_id === origin && a.revision === 1 && a.block_id === "lesson"));
    assert.equal(sent.body.parent_message_id,origin);
    await cdp.send("Page.reload",{ignoreCache:true});
    await completed(2);
    await gate(4,"allowed");
    assert.equal(countTurnPosts(), before+1);
    pass("lesson_reload_and_exact_anchors");
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await until(query("chat-visual-select"), "visual select");
    const defaultVisual = await run(`(() => {
      const sel = ${query("chat-visual-select")};
      return { value: sel?.value, label: sel?.selectedOptions?.[0]?.textContent?.trim() };
    })()`);
    assert.equal(defaultVisual.value, "");
    assert.ok(defaultVisual.label === "Tự động" || defaultVisual.label === "Auto", "default auto visual label");
    const quickTurn = await ask("Dạy mình phân số rồi đố mình một câu nhé.");
    assert.equal(quickTurn.body.visual, undefined);
    await until(`${assistants}[2]?.querySelector('[data-testid="quick-check"]')`, "inline quick check");
    const quickOrigin = await run(`${assistants}[2].dataset.messageId`);
    const beforeQuick = countTurnPosts();
    const placement = await run(`(() => {
      const msg = ${assistants}[2];
      const qc = msg?.querySelector('[data-testid="quick-check"]');
      const qcWrap = qc?.closest('[data-message-id][data-block-id]');
      const blocks = qcWrap?.parentElement ? Array.from(qcWrap.parentElement.children) : [];
      const qcIdx = blocks.indexOf(qcWrap);
      const prevEl = qcIdx > 0 ? blocks[qcIdx - 1] : null;
      const prevText = prevEl ? prevEl.innerText.trim() : "";
      const belowPrev = Boolean(prevEl && qc && prevEl.getBoundingClientRect().bottom <= qc.getBoundingClientRect().top + 2);
      const askVal = qc?.querySelector('[data-testid="quick-check-ask"]')?.getAttribute("data-annotation-value");
      const hasFeedback = Boolean(qc?.querySelector('[data-testid="quick-check-feedback"]'));
      const anyPressed = Array.from(qc?.querySelectorAll('[data-testid^="quick-check-choice-"]') || []).some((b) => b.getAttribute("aria-pressed") === "true");
      return {
        sameMsg: Boolean(msg && qc && msg.contains(qc)),
        qcIdx,
        prevTextLen: prevText.length,
        belowPrev,
        blockId: qc?.dataset.blockId,
        askVal,
        hasFeedback,
        anyPressed,
      };
    })()`);
    assert.ok(placement.sameMsg && placement.qcIdx >= 1 && placement.prevTextLen > 0 && placement.belowPrev, "text precedes inline quick_check");
    assert.equal(placement.blockId, "check");
    assert.equal(placement.askVal, "check_open");
    assert.equal(placement.hasFeedback, false);
    assert.equal(placement.anyPressed, false);
    pass("quick_check_auto_default_and_inline_placement");
    if (await run(`Boolean(${query("quick-check-hint-toggle")})`)) {
      await click("quick-check-hint-toggle");
      await until(query("quick-check-hint"), "quick check hint");
    }
    await click("quick-check-choice-0");
    await until(`${query("quick-check-feedback")}?.dataset.result === "wrong" && ${query("quick-check-feedback")}.innerText.trim().length > 0`, "quick check wrong feedback");
    assert.equal(await run(`${query("quick-check-ask")}?.getAttribute("data-annotation-value")`), "check_0");
    await click("quick-check-retry");
    await until(`!${query("quick-check-feedback")} && ${query("quick-check-choice-0")}?.getAttribute("aria-pressed") === "false"`, "quick check retry");
    assert.equal(await run(`${query("quick-check-ask")}?.getAttribute("data-annotation-value")`), "check_open");
    await click("quick-check-choice-1");
    await until(`${query("quick-check-feedback")}?.dataset.result === "correct" && ${query("quick-check-feedback")}.innerText.trim().length > 0`, "quick check correct feedback");
    assert.equal(await run(`${query("quick-check-ask")}?.getAttribute("data-annotation-value")`), "check_1");
    assert.equal(countTurnPosts(), beforeQuick);
    assert.equal(countLegacyQaPosts(), 0);
    pass("quick_check_feedback_retry_and_no_extra_posts");
    await click("quick-check-ask");
    await until(`document.querySelectorAll('[data-testid="chat-quote-chip"]').length === 1`, "quick check draft quote");
    assert.equal(countTurnPosts(), beforeQuick);
    const quickFollowup = await ask("Giải thích thêm về đáp án này giúp mình.");
    const quickAnchors = quickFollowup.body.annotations;
    assert.deepEqual(quickAnchors.map((a) => a.value), ["check_1"]);
    assert.ok(quickAnchors.every((a) => a.message_id === quickOrigin && a.revision === 1 && a.block_id === "check"));
    assert.equal(quickFollowup.body.parent_message_id, quickOrigin);
    assert.equal(countTurnPosts(), beforeQuick + 1);
    pass("quick_check_exact_anchor_check_1");
    await cdp.send("Page.reload", { ignoreCache: true });
    await completed(4);
    await until(`${assistants}[2]?.querySelector('[data-testid="quick-check"]')`, "quick check after reload");
    assert.equal(await run(`Boolean(${query("quick-check-feedback")})`), false);
    assert.equal(await run(`${query("quick-check-ask")}?.getAttribute("data-annotation-value")`), "check_open");
    assert.equal(countTurnPosts(), beforeQuick + 1);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await click("quick-check-choice-1");
    await until(`${query("quick-check-feedback")}?.dataset.result === "correct"`, "mobile quick check feedback");
    assert.ok(await run("document.documentElement.scrollWidth <= innerWidth && innerWidth === 390"));
    assert.equal(countTurnPosts(), beforeQuick + 1);
    assert.equal(countLegacyQaPosts(), 0);
    pass("quick_check_reload_and_mobile_390");
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    const oldConvUrl = await run("location.pathname");
    const oldConvId = oldConvUrl.startsWith("/app/chat/") ? oldConvUrl.slice("/app/chat/".length) : "";
    assert.ok(oldConvId.length > 0, "expected /app/chat/[id] before new chat: " + oldConvUrl);
    await click("quick-check-ask");
    await until(`document.querySelectorAll('[data-testid="chat-quote-chip"]').length === 1`, "old thread quote before new chat");
    await click("chat-new-btn");
    await until(`location.pathname === "/app/chat" && ${assistants}.length === 0 && Boolean(${query("chat-empty-state")})`, "new chat clears prior messages");
    assert.equal(await run(`document.querySelectorAll('[data-testid="chat-quote-chip"]').length`), 0);
    const newConvTurn = await ask("Cho mình một ví dụ ngắn về phép cộng phân số.");
    assert.ok(newConvTurn.path.endsWith("/turns") && !newConvTurn.path.includes(oldConvId), "new chat must post to a new conversation");
    assert.equal(newConvTurn.body.parent_message_id, null);
    assert.deepEqual(newConvTurn.body.annotations || [], []);
    await until(`location.pathname.startsWith("/app/chat/") && location.pathname !== ${JSON.stringify(oldConvUrl)}`, "new conversation url");
    assert.equal(await run(`${assistants}.length`), 1);
    assert.equal(await run(`Boolean(${query("interactive-lesson")})`), false);
    assert.equal(countLegacyQaPosts(), 0);
    pass("new_chat_from_conversation_clears_and_creates_fresh_thread");
    return;
  }
  const proposal = async (label, kind) => {
    const request = await ask("QA:" + label);
    await until(`${query("chat-proposal-card")}?.dataset.proposalKind === "${kind}"`, kind);
    const parent = await run(`Array.from(${assistants}).at(-1).dataset.messageId`);
    const count = countTurnPosts();
    const prev = decisions().length;
    await fill("chat-composer-input", "Bản nháp đang viết");
    await click("chat-proposal-action-btn");
    if (kind === "calculate") {
      await until(`Array.from(${assistants}).at(-1).innerText.includes("20%")`, "sandbox output");
    } else {
      await until(query("chat-approval-card"), "separate approval");
    }
    const clickPost = turns().at(-1);
    assert.equal(clickPost.path,request.path);
    assert.equal(clickPost.body.parent_message_id,parent);
    assert.equal(clickPost.body.proposal_revision,1);
    assert.ok(clickPost.hasIdempotencyKey);
    assert.equal(countTurnPosts(),count+1);
    assert.equal(decisions().length,prev);
    assert.equal(await run(query("chat-composer-input") + ".value"),"Bản nháp đang viết");
    assert.equal(await run(`Boolean(${query("chat-proposal-card")})`),false);
    return clickPost.body;
  };
  const calc = await proposal("compare", "calculate");
  assert.deepEqual(calc.analysis,{task:"compare_metrics",parameters:{start:75,end:90,unit:"cuốn",other_unit:"cuốn"}});
  pass("bound_calculation_20pct_and_preserved_draft");
  const search = await proposal("keywords","search_consent");
  assert.equal(search.research_query,"urban trees");
  await fill("chat-approval-query","river delta");
  await until(`${query("chat-save-query-btn")} && !${query("chat-approve-btn")}`, "no stale approval");
  await click("chat-save-query-btn");
  await until(`${query("chat-approve-btn")} && !${query("chat-approve-btn")}.disabled`, "reconfirm query");
  assert.equal(decisions().length,0);
  const edits = networkEvents.filter(e=>e.path.endsWith("/research-query") && e.method==="PATCH");
  assert.equal(edits.length,1);
  assert.equal(edits[0].body.query, "river delta");
  assert.equal(edits[0].body.revision,1);
  assert.equal(await run(query("chat-approval-query")+".value"),"river delta");
  await click("chat-approve-btn");
  await until(`Array.from(${assistants}).at(-1).innerText.includes("Synthetic bibliography fixture")`, "local MCP output");
  assert.equal(decisions().length,1);
  assert.deepEqual(decisions()[0].body,{action_id:edits[0].body.action_id,revision:2,decision:"approve"});
  pass("bound_query_edit_new_revision_and_consent");
  const draft = await proposal("draft","draft_feedback");
  assert.equal(draft.feedback.text,"Đề xuất thử nghiệm cục bộ");
  await click("chat-reject-btn");
  await until(`!${query("chat-approval-card")} && !${query("chat-run-progress")}`, "decline settled");
  assert.equal(decisions().length,2);
  assert.equal(decisions()[1].body.decision,"reject");
  assert.equal(countLegacyQaPosts(),0);
  pass("bound_feedback_rejection");
}
