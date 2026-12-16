import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Card, Modal, Portal, Text } from 'react-native-paper';
import { isFutureVietnamShow, isValidDateKey, vietnamDateKey } from './showScheduleTime';

type CalendarMonth = { year: number; month: number };

function vietnamParts() {
  const [year, month, day] = vietnamDateKey().split('-').map(Number);
  return { year, month, day };
}
function dateKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function displayDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)));
}
function isInRange(value: string) {
  if (!isValidDateKey(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const picked = Date.UTC(year, month - 1, day);
  const today = vietnamParts();
  const start = Date.UTC(today.year, today.month - 1, today.day);
  const difference = Math.round((picked - start) / 86_400_000);
  return difference >= 0 && difference <= 180;
}
function isFutureVietnamTime(day: string, time: string) {
  return isFutureVietnamShow(day, time);
}

export function SchedulePicker({ date, time, onDateChange, onTimeChange }: {
  date: string; time: string; onDateChange(value: string): void; onTimeChange(value: string): void;
}) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [clockOpen, setClockOpen] = useState(false);
  const today = vietnamParts();
  const [month, setMonth] = useState<CalendarMonth>(() => ({ year: today.year, month: today.month }));

  useEffect(() => {
    if (!date) return;
    const [year, selectedMonth] = date.split('-').map(Number);
    setMonth({ year, month: selectedMonth });
  }, [date]);

  const days = useMemo(() => {
    const offset = new Date(Date.UTC(month.year, month.month - 1, 1)).getUTCDay();
    const count = new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();
    return [...Array(offset).fill(null), ...Array.from({ length: count }, (_, index) => index + 1)];
  }, [month]);
  const times = useMemo(() => Array.from({ length: 72 }, (_, index) => {
    const minutes = 6 * 60 + index * 15;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }), []);
  const canGoPrevious = month.year > today.year || (month.year === today.year && month.month > today.month);
  const shiftMonth = (amount: number) => setMonth(current => {
    const next = new Date(Date.UTC(current.year, current.month - 1 + amount, 1));
    return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 };
  });

  return <>
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" onPress={() => setCalendarOpen(true)} style={styles.selector}>
        <View style={styles.selectorIcon}><Text>▦</Text></View>
        <View style={styles.selectorText}><Text style={styles.caption}>NGÀY CHIẾU</Text><Text variant="titleSmall" style={styles.value}>{date ? displayDate(date) : 'Chọn ngày chiếu'}</Text></View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={!date} onPress={() => setClockOpen(true)} style={[styles.selector, !date && styles.disabled]}>
        <View style={styles.selectorIcon}><Text>◷</Text></View>
        <View style={styles.selectorText}><Text style={styles.caption}>GIỜ BẮT ĐẦU</Text><Text variant="titleSmall" style={styles.value}>{time || 'Chọn giờ chiếu'}</Text></View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
    </View>

    <Portal>
      <Modal visible={calendarOpen} onDismiss={() => setCalendarOpen(false)} contentContainerStyle={styles.modalWrap}>
        <Card style={styles.modalCard}>
          <Card.Content style={styles.modalContent}>
            <Text variant="titleLarge" style={styles.title}>Chọn ngày chiếu</Text>
            <Text style={styles.hint}>Giờ Việt Nam · Chỉ chọn ngày từ hôm nay đến 6 tháng tới</Text>
            <View style={styles.monthBar}>
              <Button compact textColor="#f4f4f7" disabled={!canGoPrevious} onPress={() => shiftMonth(-1)}>‹</Button>
              <Text variant="titleMedium" style={styles.value}>{new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(month.year, month.month - 1, 1)))}</Text>
              <Button compact textColor="#f4f4f7" onPress={() => shiftMonth(1)}>›</Button>
            </View>
            <View style={styles.calendarGrid}>
              {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(label => <Text key={label} style={styles.weekday}>{label}</Text>)}
              {days.map((day, index) => {
                if (!day) return <View key={`blank-${index}`} style={styles.dayCell} />;
                const key = dateKey(month.year, month.month, day);
                const available = isInRange(key);
                const selected = key === date;
                return <Pressable key={key} disabled={!available} onPress={() => { onDateChange(key); onTimeChange(''); setCalendarOpen(false); }} style={[styles.dayCell, selected && styles.selectedDay, !available && styles.unavailableDay]}>
                  <Text style={[styles.dayText, selected && styles.selectedText, !available && styles.unavailableText]}>{day}</Text>
                </Pressable>;
              })}
            </View>
            <Button mode="text" textColor="#fb496b" onPress={() => setCalendarOpen(false)}>Đóng</Button>
          </Card.Content>
        </Card>
      </Modal>

      <Modal visible={clockOpen} onDismiss={() => setClockOpen(false)} contentContainerStyle={styles.modalWrap}>
        <Card style={styles.modalCard}>
          <Card.Content style={styles.modalContent}>
            <Text variant="titleLarge" style={styles.title}>Chọn giờ chiếu</Text>
            <Text style={styles.hint}>{date ? displayDate(date) : ''} · Các mốc cách nhau 15 phút</Text>
            <ScrollView style={styles.timeList} contentContainerStyle={styles.timeGrid}>
              {times.map(slot => {
                const available = isFutureVietnamTime(date, slot);
                const selected = slot === time;
                return <Pressable key={slot} disabled={!available} onPress={() => { onTimeChange(slot); setClockOpen(false); }} style={[styles.timeOption, selected && styles.selectedDay, !available && styles.unavailableDay]}>
                  <Text style={[styles.dayText, selected && styles.selectedText, !available && styles.unavailableText]}>{slot}</Text>
                </Pressable>;
              })}
            </ScrollView>
            <Button mode="text" textColor="#fb496b" onPress={() => setClockOpen(false)}>Đóng</Button>
          </Card.Content>
        </Card>
      </Modal>
    </Portal>
  </>;
}

const styles = StyleSheet.create({
  controls: { gap: 10 }, selector: { minHeight: 72, borderRadius: 16, borderWidth: 1, borderColor: '#383945', backgroundColor: '#171821', flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12 },
  disabled: { opacity: 0.45 }, selectorIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#39202b', alignItems: 'center', justifyContent: 'center' }, selectorText: { flex: 1, gap: 3 }, caption: { color: '#b7b8c7', fontSize: 10, letterSpacing: 1.2, fontWeight: '700' }, value: { color: '#f4f4f7', fontWeight: '700' }, chevron: { color: '#fb496b', fontSize: 30, marginRight: 4 },
  modalWrap: { margin: 18, justifyContent: 'center' }, modalCard: { borderRadius: 24, backgroundColor: '#171821', overflow: 'hidden' }, modalContent: { padding: 18, gap: 12 }, title: { color: '#f4f4f7', fontWeight: '800' }, hint: { color: '#b7b8c7', fontSize: 12 }, monthBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' }, weekday: { width: '14.2857%', textAlign: 'center', paddingVertical: 10, color: '#b7b8c7', fontWeight: '700', fontSize: 12 }, dayCell: { width: '14.2857%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 24 }, dayText: { color: '#f4f4f7', fontWeight: '600' }, selectedDay: { backgroundColor: '#f43f68' }, selectedText: { color: 'white', fontWeight: '800' }, unavailableDay: { opacity: 0.25 }, unavailableText: { color: '#b7b8c7' }, timeList: { maxHeight: 360 }, timeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }, timeOption: { width: '22%', minHeight: 42, borderRadius: 12, borderWidth: 1, borderColor: '#383945', alignItems: 'center', justifyContent: 'center' },
});
