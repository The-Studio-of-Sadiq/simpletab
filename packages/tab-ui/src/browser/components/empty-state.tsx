import * as React from "@theia/core/shared/react";

export interface EmptyStateProps {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** M8 command id associated with the action button, when one applies. */
  actionId?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  message,
  actionLabel,
  onAction,
  actionId,
}) => {
  return (
    <div className="simpletab-empty-state">
      <p className="simpletab-hint" role="status">
        {message}
      </p>
      {actionLabel !== undefined && onAction !== undefined ? (
        <button
          type="button"
          className="theia-button"
          data-action={actionId}
          data-view-only={actionId === undefined ? true : undefined}
          onClick={onAction}
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
};
