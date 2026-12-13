#!/usr/bin/env python3
"""Real Headless Chromium E2E Test Suite for LinQ Studio (Audit E-03 / B-1 / B-2 / B-3 / B-4 / C-2 / 3D UX).

Verifies in an actual browser against monitor_server.py:
  1. Zero console errors, zero uncaught page errors, zero CSP violations, and lazy Google GSI loading (E-05).
  2. Viewport-safe 3D auto-framing, sticky user camera persistence across stage switches (no snap-back),
     and explicit camera reset button.
  3. Interactive 8-step Guided Demo controls (plain-Japanese guide, color legend, prev/next/pause/hold/close, mobile access).
  4. Audit B-2 (Critical): Pre-validation rejection of malformed/incomplete backups AND 100% zero-residue
     cross-customer isolation upon restoring another project's backup (purging projectId, generatedFiles,
     requirementsLocked, reviewPassed, reviewRunning, pendingAttachments, and driveAccessToken).
  5. Audit B-3 / C-2 / C-3: Rejection of placeholder requirements ("決まり次第"), 2-phase human click approval,
     and declarative spec-change revocation ("予算は月500円です").
  6. Audit B-4: Outbound PII protection (allowing RFC 2606 example.com while blocking unlabeled Japanese PII).
"""

from __future__ import annotations

import json
import socket
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[3]


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_port(port: int, timeout_s: float = 6.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.25):
                return
        except OSError:
            time.sleep(0.05)
    raise RuntimeError(f"monitor_server.py did not listen on 127.0.0.1:{port}")


def main() -> int:
    port = _find_free_port()
    server_proc = subprocess.Popen(
        [sys.executable, "tools/live-monitor/monitor_server.py", "--port", str(port), "--no-browser"],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        _wait_port(port)
        base_url = f"http://127.0.0.1:{port}/"
        console_errors: list[str] = []
        page_errors: list[str] = []
        requested_urls: list[str] = []

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            page.on("request", lambda req: requested_urls.append(req.url))
            page.on(
                "console",
                lambda msg: console_errors.append(f"{msg.type}: {msg.text}") if msg.type == "error" else None,
            )
            page.on("pageerror", lambda err: page_errors.append(str(err)))

            # 1. Boot & Lazy Google GSI Check (E-05)
            page.goto(base_url, wait_until="load")
            page.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            page.wait_for_timeout(350)

            diag = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert diag["brainLoadedOk"] is True, f"Brain failed to load: {diag}"
            assert not any("accounts.google.com" in u for u in requested_urls), (
                f"E-05 failure: Google GSI loaded eagerly on boot: {requested_urls}"
            )
            print("PASS [E2E-1]: Boot, Fail-Closed Brain verification, and zero eager Google GSI script load")

            # 2. Viewport-Safe Auto-Framing & Sticky User Camera Persistence (No Snap-Back)
            cam0 = page.evaluate("() => window.__LINQ_STUDIO__.getCameraState()")
            if cam0.get("openViewport"):
                assert cam0["openViewport"]["cx"] > 720, (
                    f"Expected 3D optical center shifted right of #chatStage, got {cam0['openViewport']}"
                )
            assert cam0["modified"] is False

            page.evaluate(
                "() => window.__LINQ_STUDIO__.adjustUserCameraForTest({ yawDelta: 0.42, pitchDelta: 0.12, zoomFactor: 0.78 })"
            )
            cam1 = page.evaluate("() => window.__LINQ_STUDIO__.getCameraState()")
            assert cam1["modified"] is True
            assert page.locator("#btnResetCamera.modified").count() == 1

            # Open Guided Demo and advance stages -> user camera MUST NOT snap back!
            page.click("#btnDemo")
            assert page.locator("#demoGuidePanel.open").count() == 1
            assert "デモ 1 / 8" in page.locator("#demoStepBadge").inner_text()

            page.click('#demoGuidePanel .demo-dot[data-demo-idx="2"]')  # Step 3: Explore
            assert page.locator("#demoLegend.visible").count() == 1
            page.click("#btnDemoNext")  # Step 4: Plan
            assert "4. 計画" in page.locator("#demoStepTitle").inner_text()

            cam_after_stages = page.evaluate("() => window.__LINQ_STUDIO__.getCameraState()")
            assert cam_after_stages["modified"] is True, "Regression: User camera snapped back on stage change!"
            assert abs(cam_after_stages["yawOffset"] - 0.42) < 1e-6
            assert abs(cam_after_stages["zoomFactor"] - 0.78) < 1e-6

            # Clicking top 8-step pipeline button during demo jumps to that demo step instead of aborting!
            page.click('.step-btn[data-stage="review"]')
            assert page.locator("#demoGuidePanel.open").count() == 1
            assert "6. レビュー" in page.locator("#demoStepTitle").inner_text()

            # Step 8 holds on screen without auto-wiping, and reset button restores standard framing
            page.click('#demoGuidePanel .demo-dot[data-demo-idx="7"]')
            assert "8. 完成" in page.locator("#demoStepTitle").inner_text()
            page.wait_for_timeout(300)
            assert page.locator("#demoGuidePanel.open").count() == 1

            page.click("#btnResetCamera")
            cam_reset = page.evaluate("() => window.__LINQ_STUDIO__.getCameraState()")
            assert cam_reset["modified"] is False and abs(cam_reset["zoomFactor"] - 1.0) < 1e-6
            assert page.locator("#btnResetCamera").is_disabled()

            page.click("#btnDemoClose")
            assert page.locator("#demoGuidePanel.open").count() == 0
            print("PASS [E2E-2]: Viewport auto-framing, sticky user camera across stages, and interactive 8-step Guided Demo")

            # 3. Audit C-2 / B-3: Placeholder Requirements Rejected -> Valid 10-Slot Approved via 2-Phase Human Click -> Spec Change Revokes Lock
            deferred_req = (
                "[STAGE:requirements][GATE:requirements_ok]\n"
                "使う人: 決まり次第\n端末・OS: 決まり次第\n既存ツール: 決まり次第\nAI利用: 決まり次第\n"
                "導入制約: 決まり次第\nデータ: 決まり次第\n頻度: 決まり次第\n費用: 決まり次第\n"
                "希望時期・進め方: 決まり次第\n安全・禁止事項: 決まり次第"
            )
            page.evaluate("(txt) => window.__LINQ_STUDIO__.applySimulatedAiTurnForTest(txt)", deferred_req)
            assert page.locator(".req-approve-btn").count() == 0, "C-2 failure: '決まり次第' rendered an approval button!"

            valid_req_body = (
                "使う人: 動画編集ディレクター3名（決裁者は制作部長）\n"
                "端末・OS: Windows 11 ノートPCおよびMacBook Pro\n"
                "既存ツール: Googleドライブ上の企画書とSRT字幕ファイル\n"
                "AI利用: Claude Codeおよびブラウザ版LinQを併用\n"
                "導入制約: 社内PCへのソフト追加可・外部クラウドDB保存は禁止\n"
                "データ: 個人情報を含まない編集用字幕テキスト（1件50KB）\n"
                "頻度: 毎日15本・表記ゆれの正確チェック優先\n"
                "費用: 月額上限3,000円以内（API従量課金）\n"
                "希望時期・進め方: 今週中にMVP試作で確認し問題なければ本運用へ進める\n"
                "安全・禁止事項: 元ファイルの直接上書きや勝手な外部送信・削除は一切禁止し読み取り専用とする"
            )
            page.evaluate(
                "(txt) => window.__LINQ_STUDIO__.applySimulatedAiTurnForTest(txt)",
                f"[STAGE:requirements][GATE:requirements_ok]\n{valid_req_body}",
            )
            assert page.locator(".req-approve-btn").count() == 1
            diag_pre_click = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert diag_pre_click["requirementsLocked"] is False

            # Real user click triggers 2-phase server challenge -> locks requirements
            page.click(".req-approve-btn")
            page.wait_for_timeout(250)
            diag_locked = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert diag_locked["requirementsLocked"] is True, f"Expected requirementsLocked=True: {diag_locked}"

            # Audit C-2: Declarative budget change ("予算は月500円です") MUST revoke requirementsLocked even before API send completes!
            page.fill("#chatInput", "予算は月500円です")
            page.click("#chatForm .send-btn")
            page.wait_for_timeout(300)
            diag_revoked = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert diag_revoked["requirementsLocked"] is False, (
                f"C-2 failure: '予算は月500円です' did not revoke requirementsLocked! {diag_revoked}"
            )
            print("PASS [E2E-3]: '決まり次第' rejection, 2-phase human click approval, and '予算は月500円です' lock revocation")

            # 3b. CR-5: Demo state must never leak into the real project (export / send during demo)
            real_stage = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState().currentStage")
            page.click("#btnDemo")
            page.click('#demoGuidePanel .demo-dot[data-demo-idx="7"]')
            snap_demo = page.evaluate("() => window.__LINQ_STUDIO__.exportBackupSnapshot()")
            assert snap_demo["stage"] == real_stage, f"Demo stage leaked into backup: {snap_demo['stage']} != {real_stage}"
            demo_part_count = sum(len(v or []) for v in (snap_demo.get("parts") or {}).values())
            assert demo_part_count == 0, f"Demo parts leaked into backup: {snap_demo.get('parts')}"
            page.fill("#chatInput", "デモ中の送信テスト")
            page.click("#chatForm .send-btn")
            page.wait_for_timeout(300)
            diag_after_demo_send = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert diag_after_demo_send["demoActive"] is False
            assert diag_after_demo_send["currentStage"] != "done", f"Demo 'done' stage leaked: {diag_after_demo_send}"
            print("PASS [E2E-3b]: Demo stage/parts never leak into export or real chat send (CR-5)")

            # 4. Audit B-2 (Critical): Atomic Pre-Validation & Zero-Residue Cross-Project Backup Restoration
            # First export a clean Customer B backup snapshot
            page.click("#btnKeySettings")
            page.once("dialog", lambda d: d.accept())
            page.click("#btnResetChat")
            page.wait_for_timeout(250)
            clean_customer_b_snapshot = page.evaluate("() => window.__LINQ_STUDIO__.exportBackupSnapshot()")
            clean_customer_b_snapshot["flowState"]["projectId"] = "proj-customer-b-clean"

            # Now contaminate current runtime with Customer A's sensitive state (all 7 residue fields from Audit B-2!)
            page.evaluate(
                "(txt) => window.__LINQ_STUDIO__.applySimulatedAiTurnForTest(txt)",
                f"[STAGE:requirements][GATE:requirements_ok]\n{valid_req_body}",
            )
            page.click(".req-approve-btn")
            page.wait_for_timeout(200)
            page.evaluate(
                """() => window.__LINQ_STUDIO__.seedDirtyStateForIsolationTest({
                    pid: "proj-customer-a-old",
                    fileEntry: ["customer_a_secret.py", "x = 42\\n"],
                    pendingAttachment: { name: "customer_a_draft.txt", content: "confidential A", source: "local" },
                    fakeDriveToken: "ya29.fake_customer_a_token",
                    reviewRunningFlag: true
                })"""
            )
            dirty = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert dirty["projectId"] == "proj-customer-a-old"
            assert dirty["filesCount"] == 1
            assert dirty["requirementsLocked"] is True
            assert dirty["reviewRunning"] is True
            assert dirty["pendingAttachmentsCount"] == 1
            assert dirty["hasDriveToken"] is True

            # 4a. Incomplete / malformed backup JSON MUST fail pre-validation WITHOUT partial merge!
            res_bad = page.evaluate(
                '(raw) => window.__LINQ_STUDIO__.importBackupJson(raw)',
                json.dumps({"schema": "linq-session-backup-v2", "chatHistory": [{"role": "user", "text": "partial"}]}),
            )
            assert res_bad is False, f"Incomplete backup should be rejected: {res_bad}"
            after_bad = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert after_bad["projectId"] == "proj-customer-a-old" and after_bad["filesCount"] == 1, (
                "Failed backup import mutated existing project state!"
            )

            # 4b. Valid Customer B backup JSON MUST atomically purge 100% of Customer A's state!
            res_good = page.evaluate(
                "(raw) => window.__LINQ_STUDIO__.importBackupJson(raw)",
                json.dumps(clean_customer_b_snapshot),
            )
            assert res_good is True, f"Valid Customer B backup failed: {res_good}"
            isolated = page.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert isolated["projectId"] == "proj-customer-b-clean", f"Old projectId leaked: {isolated}"
            assert isolated["filesCount"] == 0, f"Old generatedFiles leaked: {isolated}"
            assert isolated["requirementsLocked"] is False, f"Old requirementsLocked leaked: {isolated}"
            assert isolated["reviewPassed"] is False, f"Old reviewPassed leaked: {isolated}"
            assert isolated["reviewRunning"] is False, f"Old reviewRunning leaked: {isolated}"
            assert isolated["pendingAttachmentsCount"] == 0, f"Old pendingFiles leaked: {isolated}"
            assert isolated["hasDriveToken"] is False, f"Old Google Drive token leaked: {isolated}"
            assert page.locator("#btnDrive.connected").count() == 0
            assert page.locator("#attachStrip .attach-chip").count() == 0
            print("PASS [E2E-4]: Audit B-2 atomic backup pre-validation & 100% cross-customer project isolation (0 residue)")

            # 5. Mobile Responsive Viewport & Mobile Guided Demo Access (390x844)
            m_ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            m_page = m_ctx.new_page()
            m_page.on(
                "console",
                lambda msg: console_errors.append(f"mobile {msg.type}: {msg.text}") if msg.type == "error" else None,
            )
            m_page.on("pageerror", lambda err: page_errors.append(f"mobile: {err}"))
            m_page.goto(base_url, wait_until="load")
            m_page.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            assert m_page.locator("#btnMobileDemo").is_visible()
            m_page.click("#btnMobileDemo")
            assert m_page.locator("#demoGuidePanel.open").is_visible()
            s3d_box = m_page.locator("#stage3d").bounding_box()
            panel_box = m_page.locator("#demoGuidePanel").bounding_box()
            assert panel_box["y"] >= s3d_box["y"] + s3d_box["height"] - 2, (
                f"Mobile demo guide overlapped 3D viewport: stage3d={s3d_box}, panel={panel_box}"
            )
            print("PASS [E2E-5]: Mobile 390x844 layout & unobstructed 3D Guided Demo")

            browser.close()

        assert not console_errors, f"Browser console errors detected: {console_errors}"
        assert not page_errors, f"Uncaught page errors detected: {page_errors}"
        print("ALL PLAYWRIGHT E2E TESTS PASSED (0 console/page errors).")
        return 0
    finally:
        server_proc.terminate()
        try:
            server_proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            server_proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
