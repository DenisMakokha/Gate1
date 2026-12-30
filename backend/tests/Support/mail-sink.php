<?php

/**
 * A post office that keeps every letter, for the tests: the smallest SMTP server, on 127.0.0.1 and the
 * port it is given. It speaks plain SMTP and offers no STARTTLS, so that a setting of tls can be seen
 * to refuse it.
 *
 *     php tests/Support/mail-sink.php <port> <directory> [--auth]
 *
 * With --auth the post asks for a password before it takes a letter (AUTH PLAIN). Each letter is written
 * to <directory>/<n>.eml, three lines of the sink's own first: X-Sink-From, X-Sink-To and X-Sink-As (the
 * name it was offered as, or none). It stands until it is stopped, or a minute after its last caller.
 */
[$port, $directory] = [(int) $argv[1], rtrim($argv[2], '/')];
$wantsPassword = in_array('--auth', $argv, true);

if (! is_dir($directory) && ! mkdir($directory, 0777, true) && ! is_dir($directory)) {
    fwrite(STDERR, "the sink could not make {$directory}\n");
    exit(1);
}

$office = @stream_socket_server("tcp://127.0.0.1:{$port}", $number, $reason);

if ($office === false) {
    fwrite(STDERR, "the sink could not listen on port {$port}: {$reason}\n");
    exit(1);
}

file_put_contents("{$directory}/open", '');
$kept = 0;

while ($caller = @stream_socket_accept($office, 60)) {
    $say = fn (string $line) => fwrite($caller, $line."\r\n");
    $say('220 sink, the post office that keeps every letter');

    $as = $from = $to = 'none';

    while (($line = fgets($caller)) !== false) {
        $command = rtrim($line, "\r\n");
        $word = strtoupper(strtok($command, ' ') ?: '');

        if ($word === 'EHLO' || $word === 'HELO') {
            $say('250-sink');
            if ($wantsPassword) {
                $say('250-AUTH PLAIN');
            }
            $say('250 OK');
        } elseif ($word === 'AUTH') {
            // AUTH PLAIN, the three parts together: the name it is offered as is the second
            $parts = explode("\0", (string) base64_decode(explode(' ', $command)[2] ?? '', true));
            $as = $parts[1] ?? 'nobody';
            $say('235 OK');
        } elseif ($word === 'MAIL') {
            $from = $command;
            $say($wantsPassword && $as === 'none' ? '530 5.7.0 Authentication required' : '250 OK');
        } elseif ($word === 'RCPT') {
            $to = $command;
            $say('250 OK');
        } elseif ($word === 'DATA') {
            $say('354 End data with <CR><LF>.<CR><LF>');
            $letter = '';

            while (($part = fgets($caller)) !== false && $part !== ".\r\n") {
                $letter .= str_starts_with($part, '..') ? substr($part, 1) : $part;
            }

            file_put_contents(sprintf('%s/%02d.eml', $directory, ++$kept), "X-Sink-From: {$from}\nX-Sink-To: {$to}\nX-Sink-As: {$as}\n".$letter);
            $say('250 OK: kept');
        } elseif ($word === 'QUIT') {
            $say('221 Bye');
            break;
        } elseif ($word === 'RSET' || $word === 'NOOP') {
            $say('250 OK');
        } else {
            $say('502 Not here');
        }
    }

    fclose($caller);
}
