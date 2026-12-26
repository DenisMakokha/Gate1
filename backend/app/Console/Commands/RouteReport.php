<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\Route;

class RouteReport extends Command
{
    protected $signature = 'gate1:route-report
        {--format=table : table, json or markdown}';

    protected $description = 'List every API route with who may call it';

    public function handle(): int
    {
        $rows = [];

        foreach (Route::getRoutes() as $route) {
            $uri = $route->uri();

            if (! str_starts_with($uri, 'api/')) {
                continue;
            }

            $middleware = $route->middleware();
            $roleRule = collect($middleware)->first(fn ($m) => str_starts_with($m, 'role:'));

            if (! in_array('auth:api', $middleware)) {
                $callers = 'public';
            } elseif ($roleRule) {
                $callers = substr($roleRule, strlen('role:'));
            } else {
                $callers = 'any signed-in user';
            }

            $rows[] = [
                'method' => implode('|', $route->methods()),
                'uri' => '/' . $uri,
                'callers' => $callers,
                'limited' => collect($middleware)->contains(fn ($m) => str_starts_with($m, 'throttle:')) ? 'yes' : '',
            ];
        }

        return match ($this->option('format')) {
            'json' => $this->renderJson($rows),
            'markdown' => $this->renderMarkdown($rows),
            default => $this->renderTable($rows),
        };
    }

    private function renderTable(array $rows): int
    {
        $this->table(['Method', 'URI', 'Who may call it', 'Limited'], $rows);

        return self::SUCCESS;
    }

    private function renderJson(array $rows): int
    {
        $this->line(json_encode($rows, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

        return self::SUCCESS;
    }

    private function renderMarkdown(array $rows): int
    {
        $this->line('| Method | URI | Who may call it |');
        $this->line('|---|---|---|');

        foreach ($rows as $row) {
            $this->line("| {$row['method']} | `{$row['uri']}` | {$row['callers']} |");
        }

        return self::SUCCESS;
    }
}
