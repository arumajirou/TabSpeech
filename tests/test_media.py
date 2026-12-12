import unittest
from unittest.mock import patch
from subprocess import CompletedProcess
from native_host import host


def result(output='', code=0):
    return CompletedProcess([], code, output, '')


class MediaTest(unittest.TestCase):
    @patch('native_host.host.call')
    def test_pauses_only_playing_browser(self, call):
        call.side_effect = [result('edge.instance1\nfirefox\nvlc\n'), result('Playing'), result(), result('Paused'), result('Paused')]
        self.assertEqual(host.pause_media(), {'ok': True, 'paused': 1})
        self.assertEqual([c.args[0] for c in call.call_args_list], [['--list-all'], ['--player=edge.instance1', 'status'], ['--player=edge.instance1', 'pause'], ['--player=edge.instance1', 'status'], ['--player=firefox', 'status']])

    @patch('native_host.host.call')
    def test_failed_pause(self, call):
        call.side_effect = [result('edge.instance1'), result('Playing'), result(code=1)]
        with self.assertRaises(RuntimeError):
            host.pause_media()
