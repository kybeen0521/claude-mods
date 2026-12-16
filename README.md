# claude-mods

Claude Code mod 모음 (플러그인 마켓플레이스).

## context-band

Claude Code 옆에 붙는 **세션 패널**입니다.

- **세션**: 모델·Effort 드롭다운(고르면 `/model`·`/effort` 실행), 현재 폴더·git 저장소, 경과 시간, 컨텍스트 윈도우(막대·토큰·항목별 내역, Desktop은 턴별 추이선)
- **사용량**: 5시간·1주 한도 사용률과 초기화까지 남은 시간
- **확장**: 컨텍스트에 실린 스킬(출처별 개수·상위 10개)과 MCP 서버별 도구 수·토큰. "스킬 N"·"MCP 서버 N" 링크를 누르면 전체 목록(스킬은 출처·토큰, MCP는 서버별 도구)이 스크롤 화면으로 열리고, "‹ 돌아가기"(또는 b)로 돌아옵니다
- **에이전트**: 하위 에이전트 진행 상태와 경과 시간. "전체 보기"로 모든 에이전트의 상태·경과 시간·요청 수 목록
- **작업**: 수정한 파일, 추가·삭제 줄 수, 할 일 목록
- **세컨드브레인**: 지정한 폴더의 문서 수, 확장자 비율, 최근 파일
- **경고 알림**: 컨텍스트 85%, 사용량 80%·90%를 처음 넘을 때 한 번 알림

터미널은 전체화면에서, Desktop 앱은 바로 패널이 열립니다. 패널이 없을 때는 입력창 위에 요약 한 줄이 나옵니다. `/context-panel`로 열고 닫습니다.

### 설치

터미널 세션의 프롬프트에서:

```
/plugin install context-band --marketplace kybeen0521/claude-mods
```

`Add marketplace?`에 `y`, 범위는 user를 고르면 이후 모든 세션에 적용됩니다.

셸에서:

```
claude plugin install context-band --marketplace kybeen0521/claude-mods
```

Claude Desktop 앱(`/plugin`이 안 됨): 입력창 옆 **+** → **Plugins** → **Add marketplace**에 `kybeen0521/claude-mods` → **Add plugin**.

### 설정

- `secondBrainPath`: 세컨드브레인 폴더의 절대 경로(`~/` 허용). 비우면 패널에 "경로 설정 필요"만 표시됩니다.

### 업데이트

```
claude plugin update context-band
```

그다음 세션에서 `/reload-plugins`.
