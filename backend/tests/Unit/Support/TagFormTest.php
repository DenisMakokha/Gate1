<?php

namespace Tests\Unit\Support;

use App\Support\TagForm;
use Tests\TestCase;

class TagFormTest extends TestCase
{
    private function form(array $over = []): TagForm
    {
        return new TagForm($over + [
            'required' => TagForm::DEFAULT_REQUIRED,
            'conditions' => [['value' => 'asthma', 'label' => 'Asthma'], ['value' => 'diabetes', 'label' => 'Diabetes']],
            'regions' => [['value' => 'nairobi', 'label' => 'Nairobi']],
            'discard_reasons' => [['value' => 'unusable', 'label' => 'Unusable footage'], ['value' => 'duplicate', 'label' => 'A duplicate']],
            'filename_template' => TagForm::DEFAULT_TEMPLATE,
        ]);
    }

    private function good(): array
    {
        return ['full_name' => 'Mary Wanjiku', 'age' => 34, 'condition' => 'asthma', 'region' => 'nairobi', 'consent_status' => 'yes'];
    }

    /** The good values with some replaced. */
    private function with(array $over): array
    {
        return array_replace($this->good(), $over);
    }

    public function test_a_clip_with_what_the_form_asks_is_well(): void
    {
        $this->assertSame([], $this->form()->validate($this->good()));
        $this->assertSame([], $this->form()->validate($this->with(['consent_note' => null, 'notes' => 'Came with her sister.'])));
        $this->assertSame([], $this->form()->validate($this->with(['age' => '34'])));
    }

    public function test_what_is_required_is_named_when_it_is_missing(): void
    {
        $errors = $this->form()->validate(['age' => 34]);

        $this->assertSame(['Enter the full name.'], $errors['full_name']);
        // Since 31 December 2026 both are typed into, so what is missing is entered rather than chosen (until then "Choose a condition.")
        $this->assertSame(['Enter the Condition.'], $errors['condition']);
        $this->assertSame(['Enter the Region.'], $errors['region']);
        $this->assertSame(['Say whether the person consented.'], $errors['consent_status']);
        $this->assertArrayNotHasKey('age', $errors, 'The age is not required by default.');
    }

    public function test_what_an_administrator_makes_required_is(): void
    {
        $form = $this->form(['required' => ['full_name' => false, 'age' => true, 'condition' => false, 'region' => false, 'consent' => false]]);

        $this->assertSame(['Enter the age.'], $form->validate(['full_name' => 'Mary Wanjiku'])['age']);
        $this->assertSame([], $form->validate(['age' => 40, 'consent_status' => 'unknown']));
        $this->assertSame(['The form has no field named height.'], $form->validate(['age' => 40, 'height' => 170])['values']);
    }

    public function test_an_age_is_a_whole_number_a_person_can_have(): void
    {
        foreach ([[-1], ['abc'], ['3.4'], [201], [true], ['  ']] as [$age]) {
            $this->assertSame(['The age is a whole number from 0 to 200.'], $this->form()->validate($this->with(['age' => $age]))['age'], 'age '.var_export($age, true));
        }

        $this->assertSame([], $this->form()->validate($this->with(['age' => 0])));
        $this->assertSame([], $this->form()->validate($this->with(['age' => 200])));
    }

    public function test_a_condition_and_a_region_are_typed_into_or_chosen_from_their_lists_as_the_administrator_says(): void
    {
        // Since 31 December 2026 both are typed into by default, the lists offered as suggestions: a value on no list is taken
        $this->assertSame([], $this->form()->validate($this->with(['condition' => 'flu', 'region' => 'Kisumu'])));

        // The administrator asks for the lists alone: a value on no list is refused, in the administrator's own words for the field
        $chosen = $this->form(['fields' => ['condition' => ['kind' => 'chosen', 'label' => 'Diagnosis'], 'region' => ['kind' => 'chosen', 'label' => 'County']]]);

        $this->assertSame(['That Diagnosis is not on the list.'], $chosen->validate($this->with(['condition' => 'flu']))['condition']);
        $this->assertSame(['That County is not on the list.'], $chosen->validate($this->with(['region' => 'Kisumu']))['region']);
        $this->assertSame(['Choose a Diagnosis.'], $chosen->validate($this->with(['condition' => '']))['condition']);
        $this->assertSame(['Enter the Diagnosis.'], $this->form(['fields' => ['condition' => ['kind' => 'typed', 'label' => 'Diagnosis']]])->validate($this->with(['condition' => '']))['condition']);

        // A value on the list is kept as the list spells it, whatever its case; one that is not is kept as typed
        $settled = $this->form()->settled($this->with(['condition' => ' Asthma ', 'region' => 'Kisumu']));

        $this->assertSame('asthma', $settled['condition']);
        $this->assertSame('Kisumu', $settled['region']);

        // Until an administrator fills a list, anything that is not empty is taken
        $empty = $this->form(['conditions' => [], 'regions' => [], 'fields' => ['condition' => ['kind' => 'chosen'], 'region' => ['kind' => 'chosen']]]);
        $this->assertSame([], $empty->validate($this->with(['condition' => 'flu', 'region' => 'Kisumu'])));
    }

    public function test_consent_is_yes_or_no(): void
    {
        $this->assertSame(['Consent is yes or no.'], $this->form()->validate($this->with(['consent_status' => 'maybe']))['consent_status']);
        $this->assertSame(['Say whether the person consented.'], $this->form()->validate($this->with(['consent_status' => 'unknown']))['consent_status']);
        $this->assertSame([], $this->form()->validate($this->with(['consent_status' => 'no'])));
    }

    public function test_a_name_is_kept_short_and_has_something_to_name_a_file_with(): void
    {
        $this->assertSame(['The name has no letters or digits in it.'], $this->form()->validate($this->with(['full_name' => '! - ?']))['full_name']);
        $this->assertSame(['The name is longer than 120 characters.'], $this->form()->validate($this->with(['full_name' => str_repeat('a', 121)]))['full_name']);
        $this->assertSame(['Keep this under 500 characters.'], $this->form()->validate($this->with(['consent_note' => str_repeat('a', 501)]))['consent_note']);
        $this->assertSame(['This is text.'], $this->form()->validate($this->with(['notes' => 12]))['notes']);
    }

    public function test_a_discard_needs_a_reason_from_the_list_and_may_have_a_note(): void
    {
        $this->assertSame(['Choose why this clip is set aside.'], $this->form()->validateDiscard([])['reason']);
        $this->assertSame(['That reason is not on the list.'], $this->form()->validateDiscard(['reason' => 'bored'])['reason']);
        $this->assertSame(['Keep this under 500 characters.'], $this->form()->validateDiscard(['reason' => 'duplicate', 'note' => str_repeat('a', 501)])['note']);
        $this->assertSame([], $this->form()->validateDiscard(['reason' => 'duplicate', 'note' => 'The same clip is on SD-015.']));
    }

    public function test_a_clip_is_named_from_the_template_and_its_values(): void
    {
        $form = $this->form();

        $this->assertSame('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4', $form->filename($this->good(), '7F3A91C2', 'mp4'));
        // An empty age goes with its separator
        $this->assertSame('MARY_WANJIKU_ASTHMA_NAIROBI__7F3A91C2.MP4', $form->filename(['full_name' => 'Mary Wanjiku', 'condition' => 'asthma', 'region' => 'nairobi'], '7F3A91C2', '.MP4'));
    }

    public function test_what_a_file_cannot_be_named_with_is_taken_out(): void
    {
        $form = $this->form();

        $this->assertSame('JEANPIERRE_MULLER_60_DIABETES_NAIROBI__A1B2C3D4.mov', $form->filename(['full_name' => 'Jean-Pierre Müller!', 'age' => 60, 'condition' => 'Diabetes', 'region' => 'Nairobi'], 'a1b2c3d4', 'mov'));
        $this->assertSame('OTTO__7F3A91C2.mp4', $form->filename(['full_name' => 'Otto'], '7F3A91C2', 'mp4'));
    }

    public function test_an_administrators_template_is_followed(): void
    {
        $form = $this->form(['filename_template' => '{CLIPTAG}-{FULLNAME}']);

        $this->assertSame('7F3A91C2-MARY_WANJIKU.mp4', $form->filename($this->good(), '7F3A91C2', 'mp4'));
    }

    public function test_a_template_that_cannot_name_every_clip_is_refused(): void
    {
        $this->assertNull(TagForm::templateError(TagForm::DEFAULT_TEMPLATE));
        $this->assertNull(TagForm::templateError('{FULLNAME}-{CLIPTAG}.final'));

        $this->assertSame('The template is empty.', TagForm::templateError('  '));
        $this->assertStringContainsString('{CLIPTAG}', TagForm::templateError('{FULLNAME}_{AGE}'));
        $this->assertStringContainsString('not a field', TagForm::templateError('{FULLNAME}_{NAME}_{CLIPTAG}'));
        $this->assertStringContainsString('cannot be named with', TagForm::templateError('{FULLNAME}/{CLIPTAG}'));
        $this->assertStringContainsString('twice', TagForm::templateError('{FULLNAME}_{FULLNAME}_{CLIPTAG}'));
    }

    public function test_lists_are_kept_in_one_shape(): void
    {
        $this->assertNull(TagForm::optionsError([['value' => ' Asthma ', 'label' => 'Asthma']]));
        $this->assertSame('The list is not a list.', TagForm::optionsError('asthma'));
        $this->assertSame('Every option needs a value.', TagForm::optionsError([['label' => 'Asthma']]));
        $this->assertSame('Two options have the value asthma.', TagForm::optionsError([['value' => 'Asthma'], ['value' => 'ASTHMA']]));

        $this->assertSame([['value' => 'asthma', 'label' => 'Asthma'], ['value' => 'flu', 'label' => 'flu']], TagForm::cleanOptions([['value' => ' Asthma ', 'label' => 'Asthma'], ['value' => 'Flu', 'label' => '']]));

        $this->assertNull(TagForm::requiredError(TagForm::DEFAULT_REQUIRED));
        $this->assertSame('Say yes or no for whether age is required.', TagForm::requiredError(['full_name' => true]));
        // Only a true yes is a yes
        $this->assertSame(['full_name' => false] + TagForm::DEFAULT_REQUIRED, TagForm::cleanRequired(['full_name' => 'yes'] + TagForm::DEFAULT_REQUIRED));
    }
}
