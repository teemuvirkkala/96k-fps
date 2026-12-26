use super::*;

#[test]
fn json_parser_keeps_order_and_rejects_ambiguity() {
    let v = parse(r#" {"b": [1, -2, true, null], "a": {"s": "x\u0041\n"}} "#).unwrap();
    let Json::Object(f) = &v else { panic!() };
    assert_eq!(f[0].0, "b");
    assert_eq!(f[0].1, Json::Array(vec![Json::Int(1), Json::Int(-2), Json::Bool(true), Json::Null]));
    assert_eq!(f[1].1, Json::Object(vec![("s".into(), Json::Str("xA\n".into()))]));
    for (text, message) in [
        ("{\"a\":1,\n \"a\":2}", "line 2 column 2: duplicate field `a`"),
        ("[1.]", "line 1 column 4: invalid number"),
        ("[1e3]", "no exponents"),
        ("[1.5e3]", "no exponents"),
        ("[01]", "invalid number"),
        ("[1,]", "unexpected character"),
        ("{} {}", "unexpected characters after the document"),
        ("\"abc", "unterminated string"),
    ] {
        let err = parse(text).unwrap_err();
        assert!(err.contains(message), "{text}: {err}");
    }
}
