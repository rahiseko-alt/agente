"""段階ゲート検査。使い方: python3 gate.py <案件フォルダ> <段階番号1-5>
段階N が「終わった」と言えるかを機械で検査する。1つでも失敗すれば終了コード1。"""
import sys, re
from pathlib import Path

def main():
    if len(sys.argv) < 3:
        print("NG: 使い方: python3 gate.py <案件フォルダ> <段階番号1-5>")
        sys.exit(1)
    d = Path(sys.argv[1])
    try:
        n = int(sys.argv[2])
    except ValueError:
        print("NG: 段階番号は 1〜5 の整数で指定してください")
        sys.exit(1)
    if not (1 <= n <= 5):
        print(f"NG: 段階番号は 1〜5 の範囲で指定してください（指定値: {n}）")
        sys.exit(1)
    err = []
    def read(p):
        f = d / p
        if not f.is_file():
            err.append(f"{p} がありません"); return ""
        return f.read_text(encoding="utf-8-sig")
    spec, prog = read("spec.md"), read("progress.md")
    skills = prog.split("使用スキル記録")[-1].split("\n## ")[0] if "使用スキル記録" in prog else ""
    def need_skill(name, stage):
        if not re.search(rf"段階{stage}.*{name}", skills): err.append(f"progress.md: 段階{stage}の使用スキル記録（{name}）がありません")
    agent_dirs = [p for p in d.iterdir() if p.is_dir() and (p / "VERSION").exists()] if d.exists() else []
    if n >= 1:
        need_skill("grill-with-docs", 1)
        if "3. 連携する道具" not in spec: err.append("spec.md: 採否記録の節がありません")
    if n >= 2:
        if "独立再調査**: 実施済み" not in spec: err.append("spec.md: 独立再調査が未実施")
        if "探した場所と未確認" not in spec: err.append("spec.md: 探した場所と未確認の記録がありません")
        if not agent_dirs: err.append("本体フォルダ（VERSION あり）がありません")
        for a in agent_dirs:
            for f in ["customer/settings.md", "mcp-config.json", "AGENTS.md"]:
                if not (a / f).is_file(): err.append(f"{a.name}/{f} がありません")
            s = (a / "customer/settings.md")
            if s.is_file() and re.search(r"<[^>\n]{1,40}>", s.read_text(encoding="utf-8-sig")): err.append("customer/settings.md に <...> の未記入があります")
    if n >= 3:
        need_skill("独立採点", 3)
        sm = read("evals/summary.md")
        has_fail = bool(re.search(r"不合格(?!\s*(?:0件|なし|ゼロ|0\b))", sm))
        has_pass = bool(re.search(r"(?<!不)合格", sm))
        if not sm.strip() or has_fail or not has_pass:
            err.append("evals/summary.md が空、または明確な合格の記録がありません（不合格が含まれるか、合格判定がありません）")
        cases = [p for p in (d / "evals").glob("*/") if p.is_dir()] if (d / "evals").exists() else []
        if len(cases) < 3: err.append("evals/ の実例が3件未満です")
    if n >= 4:
        need_skill("code-review", 4)
        read("acceptance.md")
        if not list(d.glob("*.zip")): err.append("ZIP がありません")
        for a in agent_dirs:
            if not (a / "docs/manual/manual.html").is_file(): err.append("manual.html がありません")
    if n >= 5:
        acc = read("acceptance.md")
        if acc.count("- [x]") < 7 or "- [ ]" in acc: err.append("acceptance.md の7項目がすべて [x] ではありません")
    print("\n".join("NG: " + e for e in err) or f"OK: 段階{n}のゲート合格")
    sys.exit(1 if err else 0)

if __name__ == "__main__":
    main()
