<?php

namespace App\Services;

use App\Models\Notification;
use App\Models\User;

/**
 * What the server tells a person in the app: a leader's nudge, an alert, a close-out notice
 * (05-oversight, sections 3.4 and 5). Kept until read; a row per telling, never a timer that deletes.
 */
class NotificationService
{
    /** @return array{id: int, type: string, severity: string, title: string, body: string, data: ?array, read_at: ?string, created_at: string} */
    public function tell(User $to, string $type, string $severity, string $title, string $body, ?array $data = null): array
    {
        $note = Notification::create([
            'user_id' => $to->id,
            'type' => $type,
            'severity' => in_array($severity, ['info', 'warning', 'critical'], true) ? $severity : 'info',
            'title' => $title,
            'body' => $body,
            'data' => $data,
        ]);

        return $this->describe($note);
    }

    /** The person's notifications, unread first and newest first; `limit` at most. */
    public function for(User $to, int $limit = 50): array
    {
        // Unread first, then the most severe, then the newest; alerts made in one round of the clock share a time, so among equals the one made last comes first
        return Notification::where('user_id', $to->id)
            ->orderByRaw('read_at IS NOT NULL')
            ->orderByRaw("case severity when 'critical' then 0 when 'warning' then 1 else 2 end")
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->limit($limit)
            ->get()
            ->map(fn (Notification $note) => $this->describe($note))
            ->values()
            ->all();
    }

    public function markRead(User $to, int $id): bool
    {
        $read = Notification::where('user_id', $to->id)->where('id', $id)->whereNull('read_at')->update(['read_at' => now()]);

        return $read > 0 || Notification::where('user_id', $to->id)->where('id', $id)->exists();
    }

    public function markAllRead(User $to): int
    {
        return Notification::where('user_id', $to->id)->whereNull('read_at')->update(['read_at' => now()]);
    }

    public function unreadCount(User $to): int
    {
        return Notification::where('user_id', $to->id)->whereNull('read_at')->count();
    }

    private function describe(Notification $note): array
    {
        return [
            'id' => $note->id,
            'type' => $note->type,
            'severity' => $note->severity,
            'title' => $note->title,
            'body' => $note->body,
            'data' => $note->data,
            'read_at' => $note->read_at?->toISOString(),
            'created_at' => $note->created_at->toISOString(),
        ];
    }
}
