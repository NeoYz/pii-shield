# ADR-0004: Exact-token trie restoration

- **Status:** accepted
- **Context:** iterative `split(token).join(value)` restoration rescans its own output,
  so a replacement that contains another token is substituted again. It also does not
  respect token boundaries and is O(keys × text).
- **Decision:** build a trie of mapping tokens once and scan the input once, emitting the
  longest matching token's value verbatim. Replacement text is never rescanned. The same
  implementation is used by the engine and the streaming deanonymizer (which keeps its
  holdback logic for split chunks).
- **Consequences:** no recursive substitution, exact boundaries, linear-ish time. Token
  precedence is explicit: entity mapping, then encryption tokens, then pseudonyms.
