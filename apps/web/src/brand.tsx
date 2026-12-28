export function Logo({ size = 40 }: { size?: number }) {
  return <img src="/logo.svg" width={size} height={size} alt="" />;
}

const COLOURS = ["violet", "coral", "amber", "green", "blue"];

export function Avatar({ name }: { name: string }) {
  const hash = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return (
    <span className={`avatar ${COLOURS[hash % COLOURS.length]}`} aria-hidden="true">
      {[...name][0]?.toUpperCase()}
    </span>
  );
}
