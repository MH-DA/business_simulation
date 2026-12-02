// 시안의 큰 둥근 배경 패널 (1280 × 752, 둥글기 90px)
// fill: 가운데 정렬 화면용. 머리글 아래 남은 공간에서 패널을 위아래 가운데에 두고,
//       높이는 시안 752px을 기준으로, 화면이 낮으면 (화면 높이 - 머리글 - 아래 여백)까지 줄어든다.
//       106/74/66px = 머리글 높이(기본 90·short 66·tight 58) + 아래 여백(16·8·8). 내용이 더 길면 그만큼 늘어난다.
// center: 높이는 내용만큼 두고, 남은 공간에서 위아래 가운데에만 둔다 (분석 결과·비교 결과처럼 내용이 긴 화면).
export function Panel({
  children,
  className = "",
  fill = false,
  center = false,
}: {
  children: React.ReactNode;
  className?: string;
  fill?: boolean;
  center?: boolean;
}) {
  return (
    <main className={`mx-auto w-full max-w-[1328px] px-4 sm:px-6 ${fill || center ? "flex flex-1 flex-col justify-center pb-4 short:pb-2" : "pb-10 short:pb-4"}`}>
      <div className={`rounded-[40px] bg-panel px-5 py-10 sm:rounded-panel sm:px-10 sm:py-14 xl:px-[86px] ${fill ? "min-h-[min(752px,calc(100dvh-106px))] short:min-h-[min(752px,calc(100dvh-74px))] tight:min-h-[calc(100dvh-66px)]" : ""} ${className}`}>
        {children}
      </div>
    </main>
  );
}
