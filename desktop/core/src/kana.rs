//! Hiragana and katakana in the order they're usually learned, a kana-to-romaji converter for card
//! readings, and the quiz's choices (client/src/lib/kana.ts and Languages.tsx). No AI, no network.

use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Clone, Debug, PartialEq)]
pub struct KanaRow {
    pub name: &'static str,
    pub kana: Vec<String>,
    pub romaji: Vec<&'static str>,
}

const ROWS: &[(&str, &str, &str)] = &[
    ("vowels", "あいうえお", "a i u e o"),
    ("k", "かきくけこ", "ka ki ku ke ko"),
    ("s", "さしすせそ", "sa shi su se so"),
    ("t", "たちつてと", "ta chi tsu te to"),
    ("n", "なにぬねの", "na ni nu ne no"),
    ("h", "はひふへほ", "ha hi fu he ho"),
    ("m", "まみむめも", "ma mi mu me mo"),
    ("y", "やゆよ", "ya yu yo"),
    ("r", "らりるれろ", "ra ri ru re ro"),
    ("w", "わをん", "wa wo n"),
];

fn is_hiragana(c: char) -> bool {
    ('\u{3041}'..='\u{3096}').contains(&c)
}
fn is_katakana(c: char) -> bool {
    ('\u{30A1}'..='\u{30F6}').contains(&c)
}

/// Hiragana to katakana is a fixed offset in Unicode.
pub fn to_katakana(s: &str) -> String {
    s.chars().map(|c| if is_hiragana(c) { char::from_u32(c as u32 + 0x60).unwrap_or(c) } else { c }).collect()
}

fn to_hiragana(s: &str) -> String {
    s.chars().map(|c| if is_katakana(c) { char::from_u32(c as u32 - 0x60).unwrap_or(c) } else { c }).collect()
}

/// "hiragana" or "katakana".
pub fn rows(script: &str) -> Vec<KanaRow> {
    ROWS.iter()
        .map(|(name, k, r)| {
            let k = if script == "katakana" { to_katakana(k) } else { k.to_string() };
            KanaRow { name, kana: k.chars().map(|c| c.to_string()).collect(), romaji: r.split(' ').collect() }
        })
        .collect()
}

/// Is this one of the 46 hiragana (for "n of 46 hiragana")?
pub fn is_hiragana_str(s: &str) -> bool {
    s.chars().any(is_hiragana)
}

fn base() -> &'static HashMap<char, &'static str> {
    static B: OnceLock<HashMap<char, &'static str>> = OnceLock::new();
    B.get_or_init(|| {
        let mut m = HashMap::new();
        for (_, k, r) in ROWS {
            for (c, ro) in k.chars().zip(r.split(' ')) {
                m.insert(c, ro);
            }
        }
        for (c, ro) in [
            ('が', "ga"), ('ぎ', "gi"), ('ぐ', "gu"), ('げ', "ge"), ('ご', "go"), ('ざ', "za"), ('じ', "ji"), ('ず', "zu"), ('ぜ', "ze"), ('ぞ', "zo"),
            ('だ', "da"), ('ぢ', "ji"), ('づ', "zu"), ('で', "de"), ('ど', "do"), ('ば', "ba"), ('び', "bi"), ('ぶ', "bu"), ('べ', "be"), ('ぼ', "bo"),
            ('ぱ', "pa"), ('ぴ', "pi"), ('ぷ', "pu"), ('ぺ', "pe"), ('ぽ', "po"), ('ゃ', "ya"), ('ゅ', "yu"), ('ょ', "yo"), ('ぁ', "a"), ('ぃ', "i"),
            ('ぅ', "u"), ('ぇ', "e"), ('ぉ', "o"),
        ] {
            m.insert(c, ro);
        }
        m
    })
}

/// ねこ → neko, がっこう → gakkou, しゃしん → shashin. Katakana works too.
pub fn to_romaji(input: &str) -> String {
    // The は in greetings is said "wa": こんにちは → konnichiwa, こんばんは → konbanwa.
    if input == "こんにちは" || input == "こんばんは" {
        let mut s: Vec<char> = input.chars().collect();
        s.pop();
        return to_romaji(&s.iter().collect::<String>()) + "wa";
    }
    let s: Vec<char> = to_hiragana(input).chars().collect();
    let b = base();
    let mut out = String::new();
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        let next = s.get(i + 1).copied();
        if c == 'っ' && next.is_some() {
            let r = next.and_then(|n| b.get(&n)).copied().unwrap_or("");
            if r.starts_with("ch") {
                out.push('t');
            } else if let Some(f) = r.chars().next() {
                out.push(f);
            }
            i += 1;
            continue;
        }
        if c == 'ー' {
            if let Some(l) = out.chars().last() {
                out.push(l);
            }
            i += 1;
            continue;
        }
        if let (Some(n), Some(r)) = (next, b.get(&c))
            && "ゃゅょ".contains(n)
        {
            let y = b[&n];
            if matches!(*r, "shi" | "chi" | "ji") {
                out.push_str(&r[..r.len() - 1]);
                out.push_str(&y[1..]);
            } else {
                out.push_str(&r[..r.len() - 1]);
                out.push_str(y);
            }
            i += 2;
            continue;
        }
        match b.get(&c) {
            Some(r) => out.push_str(r),
            None => out.push(c),
        }
        i += 1;
    }
    out
}

/// The quiz's four answers for question `i` in row `row_idx`: the right one and up to three from
/// this row and the ones before, in the same order the web app picks them.
pub fn choices(all: &[KanaRow], row_idx: usize, i: usize) -> Vec<String> {
    let row = &all[row_idx];
    let romaji = row.romaji[i % row.kana.len()];
    let mut others: Vec<&str> = Vec::new();
    for r in &all[..=row_idx] {
        for x in &r.romaji {
            if *x != romaji && !others.contains(x) {
                others.push(x);
            }
        }
    }
    let mut seed = (i * 7 + row_idx * 13) as i64;
    let mut pick: Vec<String> = Vec::new();
    while pick.len() < others.len().min(3) {
        seed = (seed * 31 + 17) % 997;
        let o = others[seed as usize % others.len()];
        if !pick.iter().any(|p| p == o) {
            pick.push(o.to_string());
        }
    }
    let at = (i * 3 + row_idx) % (pick.len() + 1);
    pick.insert(at, romaji.to_string());
    pick
}

/// The device voice for a language (Spanish follows Spain or Latin America); empty if not built in.
pub fn voice_for(lang: &str, variety: &str) -> &'static str {
    match lang {
        "ja" => "ja-JP",
        "es" if variety == "latam" => "es-MX",
        "es" => "es-ES",
        _ => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_match_the_web() {
        let h = rows("hiragana");
        assert_eq!(h.len(), 10);
        assert_eq!(h.iter().map(|r| r.kana.len()).sum::<usize>(), 46);
        assert_eq!(rows("katakana")[1].kana[0], "カ");
        assert_eq!(h[2].romaji[1], "shi");
    }

    #[test]
    fn romaji() {
        assert_eq!(to_romaji("ねこ"), "neko");
        assert_eq!(to_romaji("がっこう"), "gakkou");
        assert_eq!(to_romaji("こんにちは"), "konnichiwa");
        assert_eq!(to_romaji("しゃしん"), "shashin");
        assert_eq!(to_romaji("きょう"), "kyou");
        assert_eq!(to_romaji("ラーメン"), "raamen");
        assert_eq!(to_romaji("まっちゃ"), "matcha");
    }

    #[test]
    fn choices_hold_the_answer_once() {
        let all = rows("hiragana");
        for r in 0..all.len() {
            for i in 0..6 {
                let c = choices(&all, r, i);
                let right = all[r].romaji[i % all[r].kana.len()];
                assert_eq!(c.iter().filter(|x| *x == right).count(), 1);
                assert!(c.len() <= 4);
            }
        }
        assert_eq!(choices(&all, 0, 0).len(), 4);
    }
}
