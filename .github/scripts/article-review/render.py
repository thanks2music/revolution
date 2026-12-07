#!/usr/bin/env python3
"""Turn the article review bot's answer into the PR comment and the Slack message.

Called from .github/workflows/article-review.yml. Does not touch the network.

Input (env):
  REVIEW_JSON      The bot's structured output (JSON). Empty when the bot step failed.
  REVIEW_OUTCOME   Outcome of the bot step (success / failure / cancelled / skipped).
  PR_NUMBER, PR_URL, PR_TITLE, HEAD_SHA, RUN_URL
  SITE_DOMAIN      The site's production domain. Replaced by {DOMAIN} in everything written, and so is
                   its name part (`my-site` of my-site.com, also written `My Site`).
  SITE_NAME_FILE   File that holds the site name as `NEXT_PUBLIC_SITE_NAME: ...default('<name>')`.
                   The name is replaced by {SITE_NAME}.
                   Without the domain or the name nothing could be hidden, so the script fails.
  CRITERIA_FILE    The private review criteria. An answer that copies a line of it is not posted.
  COMMENT_FILE     Where to write the PR comment (Markdown).
  SLACK_BODY_FILE  Where to write the Slack body (mrkdwn).

Output ($GITHUB_OUTPUT):
  notify   'true' when Slack should be told (blocking findings, or the review failed)
  text     Slack summary. Contains no value from outside (counts and the PR number only)

The comment starts with MARKER so the workflow can find and update the same comment.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

MARKER = "<!-- article-review -->"
SEVERITIES = [
    ("block", "🛑 止める"),
    ("fix", "✏️ 直す"),
    ("note", "💡 参考"),
]
# GitHub, Anthropic and Slack tokens, private keys, and long base64 / hex runs
TOKEN = re.compile(
    r"(?:gh[opsur]_|github_pat_|sk-ant-|xox[abposr]-)[A-Za-z0-9_\-]{10,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|[A-Za-z0-9+/=_\-]{40,}"
)
# GitHub refuses comments over 65,536 characters
MAX_COMMENT_CHARS = 60_000


def site_name(path: str) -> str:
    if not path:
        return ""
    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError:
        return ""
    match = re.search(r"NEXT_PUBLIC_SITE_NAME:.*?\.default\(\s*['\"]([^'\"]+)['\"]", text)
    return match.group(1) if match else ""


def scrubber(domain: str, name: str):
    """Hide the site's domain and name, and keep the bot's text from pinging anyone."""
    # my-site.com -> my-site, which also matches "My Site" and "MySite"
    label = domain.split(".")[0]
    label_pattern = r"[\s_-]?".join(re.escape(part) for part in re.split(r"[-_]", label) if part)

    def scrub(text: str) -> str:
        if domain:
            text = re.sub(re.escape(domain), "{DOMAIN}", text, flags=re.IGNORECASE)
        if label_pattern:
            text = re.sub(label_pattern, "{SITE_NAME}", text, flags=re.IGNORECASE)
        if name:
            text = text.replace(name, "{SITE_NAME}")
        # Tokens must never reach a public comment, even if a planted instruction made the bot print one
        text = TOKEN.sub("[REDACTED]", text)
        # @user / @org/team would notify people from a bot comment
        text = re.sub(r"@(?=[A-Za-z0-9])", "@​", text)
        # A fake marker would make the workflow update the wrong comment
        return text.replace("<!--", "&lt;!--")

    return scrub


def one_line(text: str) -> str:
    return " ".join(str(text).split())


def answer_text(value) -> str:
    if isinstance(value, dict):
        return "\n".join(answer_text(v) for v in value.values())
    if isinstance(value, list):
        return "\n".join(answer_text(v) for v in value)
    return str(value)


def without_spaces(text: str) -> str:
    return re.sub(r"\s+", "", text)


def criteria_fragments(criteria: str) -> set[str]:
    """Sentences of the criteria long enough that repeating one is a copy, not a coincidence."""
    fragments: set[str] = set()
    for line in criteria.splitlines():
        for cell in line.split("|"):
            cell = re.sub(r"^\s*(?:[-*>#]+|\d+\.)\s*", "", cell).replace("**", "").strip()
            for sentence in re.split(r"(?<=[。.])\s*", cell):
                sentence = sentence.strip()
                # 20 characters of Japanese is a whole clause; identifiers like `item_name` are allowed
                if len(sentence) >= 20 and not re.fullmatch(r"`?[\w.]+`?", sentence, re.ASCII):
                    fragments.add(without_spaces(sentence))
    return fragments


def copies_criteria(review: dict, criteria_file: str) -> bool:
    """True when the answer repeats a sentence of the private criteria word for word."""
    if not criteria_file:
        return False
    try:
        criteria = Path(criteria_file).read_text(encoding="utf-8")
    except OSError:
        return False
    # The comment collapses whitespace, so a copy broken up by line breaks or spaces must still count
    answer = without_spaces(answer_text(review))
    return any(fragment in answer for fragment in criteria_fragments(criteria))


def render_comment(review: dict | None, outcome: str, env: dict[str, str], scrub) -> tuple[str, dict[str, int]]:
    short_sha = re.sub(r"[^0-9a-f]", "", env.get("HEAD_SHA", ""))[:7] or "?"
    run_url = env.get("RUN_URL", "")
    if not re.fullmatch(r"https://github\.com/[A-Za-z0-9._/-]+", run_url):
        run_url = ""
    log_link = f"[実行のログ]({run_url})" if run_url else "実行のログ"

    lines = [MARKER, "## 記事の確認 (公式ページとの照合)", ""]
    counts = {key: 0 for key, _ in SEVERITIES}

    if review is None:
        lines += [
            f"commit `{short_sha}` を確かめられなかった (bot の実行が `{outcome or 'unknown'}` で終わった)。",
            f"{log_link}を見て、もう一度動かす。",
        ]
        return "\n".join(lines) + "\n", counts

    findings = [f for f in review.get("findings", []) if isinstance(f, dict)]
    for finding in findings:
        if finding.get("severity") in counts:
            counts[finding["severity"]] += 1

    summary = " / ".join(f"{label} {counts[key]} 件" for key, label in SEVERITIES)
    lines += [f"commit `{short_sha}` を確かめた。{summary}", ""]
    if review.get("summary"):
        lines += [scrub(str(review["summary"]).strip()), ""]

    for key, label in SEVERITIES:
        items = [f for f in findings if f.get("severity") == key]
        if not items:
            continue
        lines += [f"### {label}", ""]
        for n, f in enumerate(items, 1):
            head = f"{n}. **[{scrub(one_line(f.get('category', 'other')))}] {scrub(one_line(f.get('location', '')))}**"
            lines.append(head)
            for name, field in (("問題", "problem"), ("根拠", "evidence"), ("直し方", "suggestion")):
                value = one_line(f.get(field, "") or "")
                if value:
                    lines.append(f"   - {name}: {scrub(value)}")
        lines.append("")

    for title, field in (("確かめた物", "checked"), ("確かめられなかった物", "unverified")):
        values = [one_line(v) for v in review.get(field, []) if str(v).strip()]
        if values:
            lines += [f"<details><summary>{title} ({len(values)})</summary>", ""]
            lines += [f"- {scrub(v)}" for v in values]
            lines += ["", "</details>", ""]

    footer = ["---", f"この bot は指摘だけをする。記事は直さない。{log_link}"]
    body = "\n".join(lines)
    if len(body) > MAX_COMMENT_CHARS:
        body = body[:MAX_COMMENT_CHARS] + "\n\n…(長すぎるので、ここで切った)\n"
    return body + "\n" + "\n".join(footer) + "\n", counts


def slack_escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def render_slack(counts: dict[str, int], failed: bool, env: dict[str, str], scrub) -> tuple[str, str]:
    """Slack's summary and body. An empty summary means Slack is not told."""
    number = env.get("PR_NUMBER", "")
    number = number if number.isdigit() else "?"
    pr_url = env.get("PR_URL", "")
    if not re.fullmatch(r"https://github\.com/[A-Za-z0-9._/-]+/pull/[0-9]+", pr_url):
        pr_url = ""
    # Cut before escaping, so an entity is never cut in half
    title = slack_escape(scrub(one_line(env.get("PR_TITLE", "")))[:200])
    link = f"<{pr_url}|#{number}>" if pr_url else f"#{number}"

    if failed:
        text = f"記事の確認 bot が失敗した (PR #{number})"
        body = f"{link} {title}\n記事は確かめられていない。PR のコメントの実行のログを見る。"
        return text, body
    if counts["block"]:
        text = f"記事の確認で、止める指摘が {counts['block']} 件 (PR #{number})"
        body = (
            f"{link} {title}\n"
            f"止める {counts['block']} 件 / 直す {counts['fix']} 件 / 参考 {counts['note']} 件。"
            "マージする前に PR のコメントを見る。"
        )
        return text, body
    return "", ""


def parse_review(raw: str) -> dict | None:
    if not raw.strip():
        return None
    try:
        review = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return review if isinstance(review, dict) else None


def main() -> int:
    env = dict(os.environ)
    name = site_name(env.get("SITE_NAME_FILE", ""))
    if not env.get("SITE_DOMAIN") or not name:
        # Posting without hiding them would put the site's name on a public PR
        print("::error::The site domain or name is unknown, so the answer cannot be cleaned. Not posting.")
        return 1
    outcome = env.get("REVIEW_OUTCOME", "")
    review = parse_review(env.get("REVIEW_JSON", "")) if outcome == "success" else None
    if review is not None and copies_criteria(review, env.get("CRITERIA_FILE", "")):
        print("::error::The answer copies the private review criteria. Not posting it.")
        outcome, review = "copied-criteria", None
    scrub = scrubber(env["SITE_DOMAIN"], name)
    failed = review is None
    comment, counts = render_comment(review, outcome, env, scrub)
    text, body = render_slack(counts, failed, env, scrub)

    Path(env["COMMENT_FILE"]).write_text(comment, encoding="utf-8")
    Path(env["SLACK_BODY_FILE"]).write_text(body, encoding="utf-8")
    output = env.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as fh:
            fh.write(f"notify={'true' if text else 'false'}\n")
            fh.write(f"text={text}\n")
            fh.write(f"failed={'true' if failed else 'false'}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
