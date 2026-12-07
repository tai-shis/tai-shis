export interface PanelProps {
  name: React.ReactNode;
  /**
   * Sits on the top border at the right, colored like `name`. It sets its own horizontal padding,
   * so a tag hidden at some widths leaves no gap in the border.
   */
  tag?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  active?: boolean;
  heading?: boolean;
}

export default function Panel({ name, tag, children, className, active, heading = true }: PanelProps) {
  const Container = heading ? "section" : "div";
  const Label = heading ? "h2" : "span";
  const labelColor = `transition-colors group-hover:text-accent ${active ? "text-accent" : "text-muted"}`;
  return (
    <Container data-panel className={`p-2 tui-panel relative group hover:border-border-accent transition-colors ${active ? "border-border-accent" : ""} ${className ?? ""}`}>
      <Label
        aria-hidden={heading ? undefined : true}
        className={`absolute top-0 left-3 -translate-y-1/2 bg-background px-1.5 text-sm ${labelColor}`}
      >
        {name}
      </Label>
      {children}
      {tag && (
        <div className={`absolute top-0 right-3 -translate-y-1/2 flex bg-background text-sm ${labelColor}`}>
          {tag}
        </div>
      )}
    </Container>
  );
}
