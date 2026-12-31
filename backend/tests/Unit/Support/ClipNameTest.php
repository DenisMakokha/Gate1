<?php

namespace Tests\Unit\Support;

use App\Support\TagForm;
use PHPUnit\Framework\TestCase;

/**
 * A file's name read back into the form's values by the tag form's template (TagForm::readName,
 * ClipName::read). Until 31 December 2026 a name was read by its last three parts alone, so a name
 * the form wrote read as a person called "MARY WANJIKU 34" with no age.
 */
class ClipNameTest extends TestCase
{
    private TagForm $form;

    protected function setUp(): void
    {
        parent::setUp();

        $this->form = new TagForm([
            'required' => TagForm::DEFAULT_REQUIRED,
            'fields' => TagForm::DEFAULT_FIELDS,
            'conditions' => [['value' => 'asthma', 'label' => 'Asthma'], ['value' => 'diabetes', 'label' => 'Diabetes'], ['value' => 'other', 'label' => 'Other']],
            'regions' => [['value' => 'nairobi', 'label' => 'Nairobi'], ['value' => 'mombasa', 'label' => 'Mombasa']],
            'discard_reasons' => [],
            'filename_template' => TagForm::DEFAULT_TEMPLATE,
            'fields' => TagForm::DEFAULT_FIELDS,
        ]);
    }

    public function test_a_name_the_form_wrote_is_read_back_into_its_values(): void
    {
        $this->assertSame(
            ['full_name' => 'Mary Wanjiku', 'age' => '34', 'condition' => 'asthma', 'region' => 'nairobi', 'clip_tag' => '7F3A91C2'],
            $this->form->readName('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4'),
        );
        // Whatever its case, and with a longer name
        $this->assertSame('Peter Otieno Ochieng', $this->form->readName('peter_otieno_ochieng_56_DIABETES_mombasa__9F2C1A7E.mp4')['full_name']);
        $this->assertSame('diabetes', $this->form->readName('peter_otieno_ochieng_56_DIABETES_mombasa__9F2C1A7E.mp4')['condition']);
    }

    public function test_an_empty_field_is_read_as_empty_as_the_template_writes_it(): void
    {
        // The age takes its underline with it when empty
        $this->assertSame(['full_name' => 'Mary Wanjiku', 'age' => null, 'condition' => 'asthma', 'region' => 'nairobi', 'clip_tag' => '7F3A91C2'], $this->form->readName('MARY_WANJIKU_ASTHMA_NAIROBI__7F3A91C2.MP4'));
        // So does the name
        $read = $this->form->readName('34_ASTHMA_NAIROBI__7F3A91C2.MP4');

        $this->assertSame('', $read['full_name']);
        $this->assertSame('34', $read['age']);
    }

    public function test_a_value_typed_into_a_field_and_on_no_list_is_read_too(): void
    {
        $this->assertSame(
            ['full_name' => 'Mary Wanjiku', 'age' => '34', 'condition' => 'Type 2 Diabetes', 'region' => 'nairobi', 'clip_tag' => 'ABC12345'],
            $this->form->readName('MARY_WANJIKU_34_TYPE_2_DIABETES_NAIROBI__ABC12345.MP4'),
        );
        $this->assertSame('Kwale 1', $this->form->readName('MARY_WANJIKU_34_ASTHMA_KWALE_1__7F3A91C2.MP4')['region']);
    }

    public function test_a_name_with_no_tag_and_a_name_of_the_older_rule_are_read(): void
    {
        $this->assertNull($this->form->readName('WANJIKU_34_ASTHMA_NAIROBI.MP4')['clip_tag']);
        $this->assertSame('Wanjiku', $this->form->readName('WANJIKU_34_ASTHMA_NAIROBI.MP4')['full_name']);
    }

    public function test_a_name_that_fits_nothing_is_not_read(): void
    {
        $this->assertNull($this->form->readName('C0002.MP4'));
        $this->assertNull($this->form->readName('MARY WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4'), 'Spaces are not the template\'s way');
        $this->assertNull($this->form->readName('mary_wanjiku__asthma_nairobi__7f3a91c2.MP4'), 'A double underline where the template writes one is not read');
        $this->assertNull($this->form->readName(''));
    }

    public function test_an_administrators_template_is_followed(): void
    {
        $form = new TagForm(['required' => TagForm::DEFAULT_REQUIRED, 'fields' => TagForm::DEFAULT_FIELDS, 'conditions' => [], 'regions' => [], 'discard_reasons' => [], 'filename_template' => '{REGION}-{FULLNAME}-{CLIPTAG}']);

        $this->assertSame(['full_name' => 'Mary Wanjiku', 'age' => null, 'condition' => '', 'region' => 'Nairobi', 'clip_tag' => '7F3A91C2'], $form->readName('NAIROBI-MARY_WANJIKU-7F3A91C2.MP4'));
    }
}
