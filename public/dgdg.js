import { nr } from './nummer.js';
// Sammlungen auf dem Marktplatz DGDG (dgdg.app), Canister -> Kurzname. Abgelesen von dgdg.app am 20.12.2026 (41 Sammlungen).
// Frontend und Worker (Telegram-Alarme) lesen dieselbe Liste.
export const DGDG = {
"zvycl-fyaaa-aaaah-qckmq-cai": "apes",
"sr4qi-vaaaa-aaaah-qcaaq-cai": "astros",
"lzhom-nqaaa-aaaap-ahmpq-cai": "bad",
"bzsui-sqaaa-aaaah-qce2a-cai": "bots",
"jv55j-riaaa-aaaal-abvnq-cai": "bots2",
"6wih6-siaaa-aaaah-qczva-cai": "bucks",
"dknxi-2iaaa-aaaah-qceuq-cai": "bulls",
"2n77z-oyaaa-aaaao-aakuq-cai": "cool_bones",
"e3izy-jiaaa-aaaah-qacbq-cai": "cronics",
"3kt53-zaaaa-aaaah-qczkq-cai": "crypto90s",
"y5prr-fiaaa-aaaam-qagga-cai": "dogfinity",
"qjwjm-eaaaa-aaaah-qctga-cai": "donkeys",
"3mttv-dqaaa-aaaah-qcn6q-cai": "dsa",
"3n4nf-uiaaa-aaaag-qbu6a-cai": "dsa_planets",
"s36wu-5qaaa-aaaah-qcyzq-cai": "dudes",
"llt6y-2iaaa-aaaam-qarxa-cai": "explorers",
"pk6rk-6aaaa-aaaae-qaazq-cai": "flowers",
"u2kyg-aaaaa-aaaag-qc5ja-cai": "flowers_v2",
"2dcmy-kyaaa-aaaag-qc4lq-cai": "frensnwo",
"lisfk-jqaaa-aaaag-qb37q-cai": "gnight",
"o6lzt-kiaaa-aaaag-qbdza-cai": "heads",
"poyn6-dyaaa-aaaah-qcfzq-cai": "heroes",
"lix2q-6yaaa-aaaal-qdbaa-cai": "ic_kong",
"65hl5-kaaaa-aaaag-qa5jq-cai": "ic_verse",
"gevsk-tqaaa-aaaah-qaoca-cai": "icmojis",
"6km5p-fiaaa-aaaah-qczxa-cai": "ikuzo",
"k4p2l-6qaaa-aaaam-qa2da-cai": "kawaii",
"rw7qm-eiaaa-aaaak-aaiqq-cai": "kitties",
"f5ybl-tqaaa-aaaal-qnbjq-cai": "microbo",
"oeee4-qaaaa-aaaak-qaaeq-cai": "motokos",
"rw623-hyaaa-aaaah-qctcq-cai": "ogs",
"ce2k4-aiaaa-aaaam-qa4ka-cai": "paw_collection",
"zkw4k-3yaaa-aaaal-qdf5q-cai": "peeladies",
"unssi-hiaaa-aaaah-qcmya-cai": "pets",
"lcgbg-kaaaa-aaaam-qaota-cai": "phasma",
"skjpp-haaaa-aaaae-qac7q-cai": "pineapple_punks",
"az5sd-cqaaa-aaaae-aaarq-cai": "pods",
"ah2fs-fqaaa-aaaak-aalya-cai": "pods",
"5movr-diaaa-aaaak-aaftq-cai": "puppies",
"5izaq-vyaaa-aaaah-qcz4a-cai": "rats",
"vftdc-myaaa-aaaag-qbnha-cai": "rebellion_1977",
"6pv4j-hqaaa-aaaag-qbhka-cai": "sns1ld",
"jjeno-oyaaa-aaaak-aanua-cai": "whiskers"
};
// Mit Token: DGDG-Filter auf genau diese Nummer (zeigt das NFT in der Sammlung).
export const dgdgLink = (cid, token) => DGDG[cid]
  ? `https://dgdg.app/nfts/collections/${DGDG[cid]}` + (token == null ? '' : `?selectBy=all&minMintNumber=${nr(cid, token)}&maxMintNumber=${nr(cid, token)}`)
  : null;
