#!/usr/bin/perl
# tmux-cht-ex.pl: examples and {{placeholder}} templates for tmux-cht.
#
#   list KIND OUTDIR FILE...  Extract examples from markdown FILEs (tldr pages,
#                             notes, wiki pages). Write each one to OUTDIR/N and
#                             print "N<TAB>KIND<TAB>description<TAB>first line".
#                             KIND is tpl (fill placeholders) or raw (as is).
#   slots FILE                Print the placeholders of the template in FILE,
#                             one per line.
#   fill FILE VALUES          Print the template with the placeholders replaced
#                             by the lines of VALUES. An empty line keeps
#                             "{{placeholder}}".
#
# Template syntax (tldr-pages client spec v2.3): {{text}} is a placeholder;
# {{[-s|--long]}} is an option, shown in long form; \{\{ and \}\} are literal
# braces; the outer braces win, so {{{1..3}}} is the placeholder {1..3}.
use strict;
use warnings;

my $SLOT = qr/\{\{(.+?\}*)\}\}(?!\})/;

# prep TEXT: hide escaped braces and resolve option placeholders.
sub prep {
  my ($t) = @_;
  $t =~ s/\\\{\\\{/\x01/g;
  $t =~ s/\\\}\\\}/\x02/g;
  $t =~ s/\{\{\[([^|\]]*)\|([^\]]*)\]\}\}/$2/g;
  return $t;
}
sub unhide { my ($t) = @_; $t =~ s/\x01/{{/g; $t =~ s/\x02/}}/g; return $t; }
sub slurp  { my ($f) = @_; open my $fh, '<', $f or die "tmux-cht-ex: $f: $!\n"; local $/; return <$fh>; }

my $mode = shift // '';
if ($mode eq 'slots') {
  print "$_\n" for prep(slurp(shift)) =~ /$SLOT/g;
} elsif ($mode eq 'fill') {
  my ($file, $vals) = @ARGV;
  my @v = split /\n/, slurp($vals), -1;
  my $i = 0;
  my $t = prep(slurp($file));
  $t =~ s/$SLOT/my $x = $v[$i++]; defined $x && length $x ? $x : "{{$1}}"/ge;
  print unhide($t);
} elsif ($mode eq 'list') {
  my ($kind, $out, @files) = @ARGV;
  my $n = 0;
  for my $f (@files) {
    my @l = split /\n/, slurp($f);
    my ($ctx, $i) = ('', 0);
    while ($i < @l) {
      my $line = $l[$i];
      if ($line =~ /^(`{3,}|~{3,})/) {                 # fenced block
        my $fence = $1; my @body;
        $i++;
        push @body, $l[$i++] while $i < @l && $l[$i] !~ /^\Q$fence\E\s*$/;
        $i++;
        emit($out, ++$n, $kind, $ctx, join("\n", @body)) if @body;
        next;
      }
      if ($line =~ /^- (.+)/) {                         # tldr: "- desc", then `cmd`
        my $desc = $1;
        my $j = $i + 1; $j++ while $j < @l && $l[$j] eq '';
        if ($j < @l && $l[$j] =~ /^`(.+)`$/) {
          my $cmd = $1;                               # save before the next s///
          (my $d = $desc) =~ s/\[(\w+)\]/$1/g;
          emit($out, ++$n, $kind, $d, $cmd);
          $i = $j + 1; next;
        }
      }
      if    ($line =~ /^#+\s+(.+)/) { $ctx = $1; }
      elsif ($line =~ /\S/ && $line !~ /^[>|]/) { ($ctx = $line) =~ s/^[-*]\s+//; }
      $i++;
    }
  }
} else {
  die "usage: tmux-cht-ex.pl list KIND OUTDIR FILE... | slots FILE | fill FILE VALUES\n";
}

# emit OUTDIR N KIND DESC TEXT: write one example and its index line.
sub emit {
  my ($out, $n, $kind, $desc, $text) = @_;
  open my $fh, '>', "$out/$n" or die "tmux-cht-ex: $out/$n: $!\n";
  print $fh $text; close $fh;
  (my $first = $text) =~ s/\n.*//s;
  $desc =~ s/[\t\n]/ /g; $first =~ s/\t/ /g;
  print join("\t", $n, $kind, substr($desc, 0, 80), $first), "\n";
}
