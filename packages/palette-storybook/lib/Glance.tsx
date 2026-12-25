// The Introduction's specimens, read from the same tokens as Foundations.
import { applyAccent } from "../../komo/src/accent.ts";
import { PRESETS, fontSizes, radii } from "./tokens.ts";

function Accent({ name, value }: { name: string; value: string }) {
  return (
    <figure className="sb-glance-swatch">
      <span
        ref={(node) => {
          if (node) applyAccent(node, value);
        }}
      >
        Aa
      </span>
      <figcaption>
        {name}
        <code>{value}</code>
      </figcaption>
    </figure>
  );
}

export function Glance() {
  const sizes = fontSizes().slice(0, 6);
  return (
    <div className="sb-glance">
      <div className="sb-glance-row">
        {PRESETS.map(([name, value]) => (
          <Accent key={value} name={name} value={value} />
        ))}
      </div>
      <div className="sb-glance-type">
        {sizes.map(({ value }) => (
          <span key={value} style={{ fontSize: value }}>
            {value} Reply to Sam
          </span>
        ))}
      </div>
      <div className="sb-glance-row">
        {radii()
          .filter(({ value }) => /^(4|8|12|16|999)px$|%$/.test(value))
          .map(({ value }) => (
            <figure key={value} className="sb-glance-radius">
              <span style={{ borderRadius: value }} />
              <figcaption>
                <code>{value}</code>
              </figcaption>
            </figure>
          ))}
      </div>
    </div>
  );
}
