#define COS_AUDITOR_TEST_MAIN
#include "cos-github-auditor.c"
#include <assert.h>

static void test_sanitize_ascii(void) {
    strbuf out;
    const char *input = "hello \xE2\x80\x94 world \xE2\x80\x93 \xE2\x80\x9Cquoted\xE2\x80\x9D \xE2\x80\x98hi\xE2\x80\x99 done\xE2\x80\xA6\x07";
    assert(sanitize_ascii(input, &out) == 0);
    assert(strcmp(out.data, "hello - world - \"quoted\" 'hi' done...") == 0);
    sb_free(&out);
    printf("PASS test_sanitize_ascii\n");
}

static void test_redact_secrets(void) {
    strbuf out;
    const char *input =
        "tok=gho_1234567890abcdefghijklmnop "
        "key=sk-1234567890abcdefghijklmnop "
        "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc "
        "-----BEGIN OPENSSH PRIVATE KEY-----\nabcdef\n-----END OPENSSH PRIVATE KEY----- "
        "disk-space-check";
    assert(redact_secrets(input, 0, &out) == 0);
    assert(strstr(out.data, "1234567890abcdefghijklmnop") == NULL);
    assert(strstr(out.data, "eyJhbGciOi") == NULL);
    assert(strstr(out.data, "abcdef") == NULL);
    assert(strstr(out.data, "gho_[REDACTED]") != NULL);
    assert(strstr(out.data, "sk-[REDACTED]") != NULL);
    assert(strstr(out.data, "Bearer [REDACTED_TOKEN]") != NULL);
    assert(strstr(out.data, "[REDACTED_PRIVATE_KEY]") != NULL);
    assert(strstr(out.data, "disk-space-check") != NULL);
    sb_free(&out);
    printf("PASS test_redact_secrets\n");
}

static void test_verdict_and_markdown(void) {
    const char *fenced =
        "```json\n"
        "{\"verdict\":\"APPROVED_WITH_NOTES\",\"riskLevel\":\"LOW\","
        "\"summary\":\"Tight optimization \xE2\x80\x94 zero behavior change.\","
        "\"findings\":[{\"severity\":\"LOW\",\"location\":\"src/foo.c:42\","
        "\"title\":\"Check overflow\",\"detail\":\"Guard len*2.\",\"fix\":\"if (len > MAX/2) return -1;\"}],"
        "\"walkthrough\":[{\"file\":\"src/foo.c\",\"area\":\"code\",\"impact\":\"LOW\",\"summary\":\"Fast path | safe.\"}],"
        "\"insights\":[\"Cuts 1 heap alloc per call.\"]}\n"
        "```";
    audit_verdict v;
    assert(parse_audit_verdict(fenced, &v) == 0);
    assert(strcmp(v.verdict, "APPROVED_WITH_NOTES") == 0);
    assert(strcmp(v.risk_level, "LOW") == 0);
    assert(strcmp(v.summary, "Tight optimization - zero behavior change.") == 0);
    assert(v.finding_count == 1);
    assert(strcmp(v.findings[0].location, "src/foo.c:42") == 0);
    assert(v.walkthrough_count == 1);
    assert(v.insight_count == 1);

    strbuf md;
    assert(format_signoff_markdown("Fracital/powerMouse", "abcdef1234567890", "gpt-6", &v, &md) == 0);
    assert(strstr(md.data, "## holyWisp AI Audit - Commit Sign-Off") != NULL);
    assert(strstr(md.data, "| `APPROVED_WITH_NOTES` | `YES` | `LOW` | **ChatGPT gpt-6** | n/a |") != NULL);
    assert(strstr(md.data, "> [!NOTE]") != NULL);
    assert(strstr(md.data, "### Findings") != NULL);
    assert(strstr(md.data, "### Change Walkthrough") != NULL);
    assert(strstr(md.data, "Fast path \\| safe.") != NULL);
    assert(strstr(md.data, "cos-github-auditor") != NULL);
    for (size_t i = 0; i < md.len; i++) {
        assert((unsigned char)md.data[i] < 0x80);
    }
    sb_free(&md);

    /* Fail-closed checks */
    assert(parse_audit_verdict("", &v) != 0);
    assert(parse_audit_verdict("looks great!", &v) != 0);
    assert(parse_audit_verdict("{\"verdict\":\"MAYBE\",\"summary\":\"hmm\"}", &v) != 0);
    assert(parse_audit_verdict("{\"verdict\":\"APPROVED\",\"summary\":\"\"}", &v) != 0);
    printf("PASS test_verdict_and_markdown\n");
}

static void test_extract_gemini_text(void) {
    const char *sample =
        "{\"response\":{\"candidates\":[{\"content\":{\"role\":\"model\","
        "\"parts\":[{\"text\":\"{\\\"verdict\\\":\\\"APPROVED\\\"\"},"
        "{\"text\":\",\\\"summary\\\":\\\"Clean.\\\"}\"}]}}]}}";
    strbuf out;
    assert(extract_gemini_text(sample, strlen(sample), &out) == 0);
    audit_verdict v;
    assert(parse_audit_verdict(out.data, &v) == 0);
    assert(strcmp(v.verdict, "APPROVED") == 0);
    sb_free(&out);
    printf("PASS test_extract_gemini_text\n");
}

static void test_yaml_token_loader(void) {
    const char *yaml =
        "other.host:\n"
        "    oauth_token: wrong_token_123456\n"
        "github.com:\n"
        "    user: e9x\n"
        "    oauth_token: \"gho_test_token_9876543210\"\n"
        "    git_protocol: https\n";
    char tok[128];
    assert(load_github_token_from_yaml(yaml, tok, sizeof(tok)) == 0);
    assert(strcmp(tok, "gho_test_token_9876543210") == 0);
    printf("PASS test_yaml_token_loader\n");
}

int main(void) {
    test_sanitize_ascii();
    test_redact_secrets();
    test_verdict_and_markdown();
    test_extract_gemini_text();
    test_yaml_token_loader();
    printf("ALL 5/5 TESTS PASSED\n");
    return 0;
}
