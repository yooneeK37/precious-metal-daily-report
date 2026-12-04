# 데이터 출처 (수집가용)

우선순위: ① 1차 출처 → ② 공신력 있는 집계처 → ③ 교차확인용(뉴스·포털). ③ 단독 값은 채택하지 않는다.

| CSV 컬럼 | 지표 | 단위 | ① 1차 출처 | ② 대체 |
|---|---|---|---|---|
| sp500 | S&P500 종가 | pt | S&P Dow Jones Indices | FRED `SP500` |
| kospi_foreign_net | KOSPI 외국인 순매수 | 억원 | KRX 정보데이터시스템(투자자별 거래실적) | pykrx `get_market_trading_value_by_date` |
| ust10y / ust2y | 美국채 10Y / 2Y | % | U.S. Treasury Daily Par Yield | FRED `DGS10`, `DGS2` |
| kr10y / kr3y | 국고채 10Y / 3Y | % | 금융투자협회 최종호가수익률 | 한국은행 ECOS 817Y002 |
| usdkrw | 원/달러 **매매기준율** | 원 | 서울외국환중개 (smbs.biz) | ECOS 731Y001 (원/달러 매매기준율) |
| jpykrw | 원/100엔 재정환율 | 원 | 서울외국환중개 | ECOS 731Y001 |
| dubai | 두바이유 현물 | USD/bbl | 한국석유공사 페트로넷 | KOMIS |
| gold | 금 | USD/oz | LBMA Gold Price PM | KOMIS / COMEX 근월물(대체 시 명시) |
| palladium | 팔라듐 | USD/oz | LBMA Palladium Price PM | KOMIS / NYMEX 근월물(대체 시 명시) |
| nickel | 니켈 LME 종가(Cash Official) | USD/t | LME | 조달청 비축물자 국제원자재가격, KOMIS |
| copper | 구리 LME 종가(Cash Official) | USD/t | LME | 조달청, KOMIS |

계산 컬럼(수집 불필요): 美 10Y-2Y, 韓 10Y-3Y 스프레드(bp).

## 주의
- 매매기준율은 당일 오전 고시값이 '당일' 기준이다. 보고서의 '전일' 행에는 전일 고시 매매기준율을 쓴다.
- LBMA/LME는 런던 기준 — 한국 영업일과 휴일이 다르다. 해외 휴장일은 결측으로 두고(추정 금지) CSV 해당 칸을 비운다.
- 외국인 순매수 부호: 순매수 +, 순매도 −. 단위 억원으로 통일.
- 출처 간 차이 허용: 금·Pd ±0.3%, 환율 ±0.5원, 금리 ±1bp. 초과 시 1차 출처 채택하고 curation_log에 기록.
