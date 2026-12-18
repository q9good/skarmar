"""Exercise the real lesson outbox, edits and workbook against isolated data."""
import os
import re
from io import BytesIO
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from openpyxl import load_workbook
from playwright.sync_api import expect, sync_playwright

base = os.environ['SKARMA_TEST_URL'].rstrip('/')
assert urlparse(base).hostname in {'localhost', '127.0.0.1', '::1'}
out = Path('.local/classroom-activities')
out.mkdir(exist_ok=True)
headers = {'X-Skarma-Request': '1', 'X-Skarma-Contract': 'skarmar.prd.v1',
           'X-Skarma-Data-Epoch': 'formal-20261101'}
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE'),
                                 headless=True, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)

    def control(name, role='button'):
        return page.get_by_role(role, name=name, exact=True)

    def click(name):
        control(name).click()

    def field(name):
        return control(name, 'textbox')

    def lessons():
        return page.request.get(base + '/api/prd/state', headers=headers).json()['lessons']

    def check_activity_first():
        choices = page.get_by_role('dialog').get_by_role('checkbox')
        expect(choices.first).to_have_attribute('aria-label', '课堂活动')
        expect(choices.nth(1)).to_have_attribute('aria-label', '老师交代的练习或建议')
        expect(choices.first).to_be_visible()

    def record():
        click('记录课堂')
        click('课程名称（必填）：请选择课程')
        click('合成游戏课')
        click('授课老师（必填）：请选择老师')
        click('合成林老师')
        click('补充观察')
        check_activity_first()

    def finish():
        click('提交记录')
        expect(page.get_by_role('dialog')).to_have_count(0)
        expect(control('补充课堂观察')).to_be_visible(timeout=20000)
        click('完成')

    page.goto(base)
    field('账号').fill('owner')
    page.get_by_label('密码', exact=True).fill('synthetic-prd-ui-password')
    click('登录')
    expect(control('记录课堂')).to_be_visible()
    assert not lessons()
    for kind, name in [('course', '合成游戏课'), ('teacher', '合成林老师')]:
        key = str(uuid4())
        body = {'id': key, 'operation_id': str(uuid4()), 'expected_version': None,
                'change_note': '', 'mutation': {'kind': 'catalog', 'value':
                    {'kind': kind, 'name': name, 'active': True}}}
        assert page.request.put(base + '/api/prd/records/' + key, headers=headers, data=body).ok
    page.reload()
    record()
    control('课堂活动', 'checkbox').click()
    field('课堂活动 1').fill('轮流投球')
    click('添加一条课堂活动')
    field('课堂活动 2').fill('按颜色配对积木')
    field('课堂活动 1').scroll_into_view_if_needed()
    page.screenshot(path=out / 'entry.png')
    click('关闭记录课堂')
    page.reload()
    click('继续课记')
    click(re.compile('^继续：.*合成游戏课'))
    expect(field('课堂活动 2')).to_have_value('按颜色配对积木')
    click('添加一条课堂活动')
    field('课堂活动 3').fill('   ')
    finish()
    original, = lessons()
    items = original['observation']['items']
    assert [i['content'] for i in items] == ['轮流投球', '按颜色配对积木']
    assert len({i['id'] for i in items}) == 2 and all(i['kind'] == 'activity_notes' for i in items)
    assert not original['observation']['teacher_notes'] and original['request_generation'] == 1
    page.reload()
    click('记录')
    field('搜索课堂观察和老师建议').fill('配对积木')
    expect(page.get_by_text('匹配来源：课堂活动', exact=True)).to_be_visible()
    only = control('只看老师建议', 'checkbox')
    only.click()
    expect(page.get_by_test_id('prd-lesson-' + original['id'])).to_have_count(0)
    only.click()
    click(re.compile('^查看课记：合成游戏课'))
    click('补充／修改课堂观察')
    check_activity_first()
    click('移除课堂活动 1')
    field('课堂活动 1').fill('按形状配对积木')
    control('老师交代的练习或建议', 'checkbox').click()
    field('老师交代的练习或建议 1').fill('回家先示范一次')
    click('提交记录')
    expect(page.get_by_role('dialog')).to_have_count(0)
    updated, = lessons()
    for key in ['id', 'created_at', 'course', 'teacher', 'creator_id', 'creator_name']:
        assert updated[key] == original[key]
    obs = updated['observation']
    assert obs['business_date'] == original['observation']['business_date']
    assert obs['items'][0]['id'] == items[1]['id'] and len(obs['items']) == 2
    assert obs['activity_notes'] == '按形状配对积木' and obs['teacher_notes'] == '回家先示范一次'
    page.reload()
    click('查看课记：合成游戏课 · 合成林老师')
    dialog = page.get_by_role('dialog')
    for text in ['1. 课堂活动', '按形状配对积木', '2. 老师建议', '回家先示范一次']:
        expect(dialog.get_by_text(text, exact=True)).to_be_visible()
    page.screenshot(path=out / 'detail.png')
    click('关闭课记详情')
    book = load_workbook(BytesIO(page.request.get(base + '/api/prd/export.xlsx', headers=headers).body()))
    columns, row = list(book['机构课记'].values)[:2]
    for label, value in [('课堂活动', obs['activity_notes']), ('老师建议', obs['teacher_notes'])]:
        assert row[next(i for i, col in enumerate(columns) if col.endswith(label))] == value
    record()
    click('提交记录')
    expect(page.get_by_role('dialog')).to_have_count(0)
    expect(control('补充课堂观察')).to_be_visible(timeout=20000)
    blank, = [l for l in lessons() if l['id'] != original['id']]
    assert not blank['observation'].get('activity_notes') and not blank['request_generation']
    # Same day, course and teacher. Follow the receipt to the second lesson.
    click('补充课堂观察')
    check_activity_first()
    expect(control('课堂活动', 'checkbox')).not_to_be_checked()
    page.screenshot(path=out / 'after-submit.png')
    control('课堂活动', 'checkbox').click()
    field('课堂活动 1').fill('合成拼图')
    click('添加一条课堂活动')
    field('课堂活动 2').fill('合成找颜色')
    click('提交记录')
    expect(page.get_by_role('dialog')).to_have_count(0)
    page.reload()
    expect(control('记录课堂')).to_be_visible()
    saved = {l['id']:l for l in lessons()}
    assert len(saved) == 2 and saved[original['id']] == updated
    amended = saved[blank['id']]
    assert amended['observation']['activity_notes'] == '合成拼图\n合成找颜色'
    assert not amended['observation']['teacher_notes']
    assert amended['observation_version'] == blank['observation_version'] + 1
    print('PASS receipt and detail both show activities first. Receipt supplements only the intended same-day lesson.')
    assert not errors, errors
    print('PASS optional activities first, draft, queued upload, search, edit, details, independent teacher advice, Excel, blank lesson')
    browser.close()
